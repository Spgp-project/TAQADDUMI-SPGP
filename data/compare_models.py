#!/usr/bin/env python3
"""
Compares SPGP's fuzzy engine with trained classifiers on the real student records (Section 5.1.3 of the report).

    npm run evaluate -- --csv results.csv
    python data/compare_models.py results.csv

Logistic regression and Random Forest get the same inputs as the engine: the marks known before the final exam
(as one percentage), or these marks and the absence. They are trained and tested on different students: five folds,
repeated ten times with other folds. In the same way, the engine's three cut-offs (55, 70 and 85) are fitted to one
group of students and tested on the others. The confidence intervals come from 10,000 bootstrap samples of students,
because a student can have several records.

Needs pandas and scikit-learn:  pip install pandas scikit-learn
"""
import sys

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

REPEATS, FOLDS, SAMPLES, SURE = 10, 5, 10_000, 0.80
MODELS = {
    "Logistic regression": lambda seed: make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)),
    "Random Forest": lambda seed: RandomForestClassifier(n_estimators=300, min_samples_leaf=5, random_state=seed),
}
INPUTS = {"marks": ["standing"], "marks and absence": ["standing", "absence"]}
BANDS, CUTOFFS = ["Fail", "Low", "Moderate", "High"], [55, 70, 85]
GRID = np.arange(0, 100.5, 0.5)


class TunedCutoffs:
    """The engine with marks alone puts a standing into a band by three cut-offs. This moves them to fit the training
    students best; of equally good places, the one nearest to SPGP's own cut-off is taken."""

    def fit(self, x, y):
        below = {b: np.array([(x[y == b, 0] < c).sum() for c in GRID]) for b in BANDS}
        gain = [below[a] - below[b] - 1e-4 * np.abs(GRID - c) for a, b, c in zip(BANDS, BANDS[1:], CUTOFFS)]
        best = max(((gain[0][: m + 1].max() + gain[1][m] + gain[2][m:].max(), m) for m in range(len(GRID))))[1]
        self.cutoffs = [GRID[gain[0][: best + 1].argmax()], GRID[best], GRID[best + gain[2][best:].argmax()]]
        return self

    def predict(self, x):
        return np.array(BANDS)[np.searchsorted(self.cutoffs, x[:, 0], side="right")]


def cross_validate(d, columns, model):
    """Share of the ten repeats in which each record was predicted correctly."""
    x, y, groups = d[columns].to_numpy(float), d.real.to_numpy(), d.student.to_numpy()
    right = np.zeros(len(d))
    for seed in range(REPEATS):
        for train, test in StratifiedGroupKFold(FOLDS, shuffle=True, random_state=seed).split(x, y, groups):
            right[test] += model(seed).fit(x[train], y[train]).predict(x[test]) == y[test]
    return right / REPEATS


def student_samples(d, seed=1):
    """10,000 samples of students: how often each record is counted in each sample."""
    rng = np.random.default_rng(seed)
    code, names = pd.factorize(d.student)
    counts = rng.multinomial(len(names), np.full(len(names), 1 / len(names)), size=SAMPLES)
    return counts[:, code]


def interval(w, value, use=None):
    """95% interval of a mean over records, in points."""
    use = np.ones(len(value), bool) if use is None else use
    return (w[:, use] @ value[use]) / w[:, use].sum(1)


def show(values):
    lo, hi = np.percentile(100 * values, [2.5, 97.5])
    return f"({lo:.1f} to {hi:.1f})"


def share(value):
    """A percentage with one decimal; 81.25 becomes 81.3, as on SPGP's page."""
    return f"{np.floor(1000 * value + 0.5) / 10:5.1f}%"


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    data = pd.concat([pd.read_csv(f) for f in sys.argv[1:]])
    for name, d in data.groupby("dataset", sort=False):
        d = d.reset_index(drop=True)
        w = student_samples(d)
        print(f"\n{name}: {len(d)} records, {d.student.nunique()} students")
        engine = {"marks": (d.engine_marks == d.real).to_numpy(float), "marks and absence": (d.engine_rule == d.real).to_numpy(float)}
        for inputs, columns in INPUTS.items():
            e = engine[inputs]
            print(f"  {'Fuzzy engine':20s} {inputs:18s} {share(e.mean())} {show(interval(w, e))}")
            for model, make in MODELS.items():
                c = cross_validate(d, columns, make)
                print(f"  {model:20s} {inputs:18s} {share(c.mean())}   {100 * (c - e).mean():+.1f} points against the engine {show(interval(w, c - e))}")
        c = cross_validate(d, ["standing"], lambda seed: TunedCutoffs())
        print(f"  {'Tuned cut-offs':20s} {'marks':18s} {share(c.mean())}   {100 * (c - engine['marks']).mean():+.1f} points against the engine {show(interval(w, c - engine['marks']))}; fitted to all students: {', '.join(f'{c:g}' for c in TunedCutoffs().fit(d[['standing']].to_numpy(float), d.real.to_numpy()).cutoffs)}")
        for inputs, column in {"marks": "certainty_marks", "marks and absence": "certainty_rule"}.items():
            e, sure = engine[inputs], (d[column] >= SURE).to_numpy()
            gap = interval(w, e, sure) - interval(w, e, ~sure)
            print(f"  Certainty {SURE:.2f} or more, {inputs}: {int(e[sure].sum())} of {sure.sum()} = {share(e[sure].mean()).strip()} right; below: {int(e[~sure].sum())} of {(~sure).sum()} = {share(e[~sure].mean()).strip()}; difference {100 * (e[sure].mean() - e[~sure].mean()):.1f} points {show(gap)}")


if __name__ == "__main__":
    main()
