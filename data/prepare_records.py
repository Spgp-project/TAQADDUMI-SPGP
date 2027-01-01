#!/usr/bin/env python3
"""
Turns the two published files of real student records into the one module that SPGP uses
(src/data/realRecords.data.js). Run it only if a dataset changes; the module is already in the project.

    python data/prepare_records.py <daffodil.csv> <nebraska.xlsx>

Sources (both CC BY 4.0, both already without names):
  Kayser, S. M. M. (2025). Zenodo. https://doi.org/10.5281/zenodo.17467667
  Chen, C. (2025).         Zenodo. https://doi.org/10.5281/zenodo.15768314

What it does, and nothing else:
  1. checks that each file is the published one (MD5 from its Zenodo page);
  2. leaves out the records that cannot be tested, and prints why and how many;
  3. renumbers the records from 1 and keeps the row of the published file, so that every record can be traced;
  4. replaces the publisher's student codes with plain numbers;
  5. writes the marks exactly as published. Percentages are worked out by SPGP, not here.

Needs pandas and openpyxl:  pip install pandas openpyxl
"""
import hashlib
import json
import re
import sys
from pathlib import Path

import pandas as pd

OUT = Path(__file__).resolve().parent.parent / "src" / "data" / "realRecords.data.js"
MD5 = {"daffodil": "862a1f14653dee3949a50476ccdb2e27", "nebraska": "ce13a4b34b5425fe79ab768974cfe82a"}


def say(msg):
    print(f"[prepare] {msg}")


def check_md5(path, key):
    got = hashlib.md5(Path(path).read_bytes()).hexdigest()
    if got != MD5[key]:
        sys.exit(f"[prepare] {path} is not the published {key} file (MD5 {got}, expected {MD5[key]}).")
    say(f"{key}: the file matches its published checksum")


def num(v):
    """Shortest exact form: 22.0 -> 22, 10.195 -> 10.195."""
    f = round(float(v), 6)
    return int(f) if f == int(f) else f


def daffodil(path):
    check_md5(path, "daffodil")
    d = pd.read_csv(path)
    d.columns = [
        "student", "term", "year_position", "semester_group", "code", "title", "family", "type", "section",
        "att", "ct", "mid", "final", "lab_final", "report", "performance", "presentation", "assignment",
        "total", "grade", "flag", "comment", "cohort_avg", "z", "gap", "difficulty", "unnamed",
    ]
    d["row"] = range(len(d))  # 0 = first record under the header of the published file
    for c in ["att", "ct", "mid", "final", "lab_final", "report", "performance", "total"]:
        d[c] = pd.to_numeric(d[c], errors="coerce")
    d["section_id"] = d.title.str.extract(r"Section ID:\s*(\d+)")[0]
    lab = d.type.eq("Lab")
    say(f"daffodil: {len(d)} records of {d.student.nunique()} students")

    needed = d.att.notna() & d.total.notna() & ((~lab & d.ct.notna() & d.mid.notna()) | (lab & d.performance.notna() & d.report.notna()))
    say(f"daffodil: {int((~needed).sum())} left out, a mark that the engine needs is missing")
    k = d[needed]
    over = k.section_id.eq("149855")  # report marks above the stated maximum of 25
    say(f"daffodil: {int(over.sum())} left out, section 149855 has report marks above the stated maximum of 25 (highest {k[over].report.max():g})")
    k = k[~over]
    incomplete = k.grade.astype(str).str.strip().eq("I")
    say(f"daffodil: {int(incomplete.sum())} left out, graded 'incomplete', so there is no final result")
    k = k[~incomplete].copy()
    say(f"daffodil: {len(k)} records of {k.student.nunique()} students kept")

    small = {"And": "and", "Of": "of", "With": "with"}
    k["course"] = k.code.str.replace(r"\s*Section\s*$", "", regex=True).str.strip()
    k["name"] = k.family.map(lambda s: " ".join(small.get(w, w) for w in s.split()))
    k["scheme"] = k.type.map({"Theory": "theory", "Lab": "lab"})
    courses = sorted({(r.course, r.name_, r.scheme) for r in k.rename(columns={"name": "name_"}).itertuples()})
    order = {t: i for i, t in enumerate(["Fall 2023", "Spring 2024", "Fall 2024", "Spring 2025", "Summer 2025"])}
    students = {s: i + 1 for i, s in enumerate(dict.fromkeys(k.sort_values("row").student))}
    records = []
    for n, r in enumerate(k.sort_values("row").itertuples(), start=1):
        a, b, f = (r.ct, r.mid, r.final) if r.scheme == "theory" else (r.performance, r.report, r.lab_final)
        records.append([n, r.row, students[r.student], courses.index((r.course, r.name, r.scheme)), order[r.term], num(r.att), num(a), num(b), None if pd.isna(f) else num(f), num(r.total)])
    return {
        "id": "daffodil",
        "university": "Daffodil International University",
        "country": "Bangladesh",
        "short": "Daffodil",
        "prefix": "D",
        "subject": "Multimedia and creative technology, eight courses, Fall 2023 to Summer 2025",
        "authors": "Kayser, S. M. M.",
        "year": 2025,
        "title": "A longitudinal study of student performance and curriculum evolution across repeated course offerings under the same instructor in creative-technology education (Fall 2023 – Summer 2025)",
        "doi": "10.5281/zenodo.17467667",
        "licence": "CC BY 4.0",
        "licenceUrl": "https://creativecommons.org/licenses/by/4.0/",
        "md5": MD5["daffodil"],
        "published": {"records": int(len(d)), "students": int(d.student.nunique())},
        "changes": "76 of the 755 published records are left out (8 lack a needed mark, 34 are from a section with report marks above the maximum, 34 are graded incomplete). The records are renumbered and the student codes are replaced by numbers; the marks are as published.",
        "schemes": {
            "theory": [
                {"id": "ct", "name": "Class tests", "kind": "quiz", "max": 15, "known": True},
                {"id": "mid", "name": "Midterm exam", "kind": "midterm", "max": 25, "known": True},
                {"id": "pa", "name": "Presentation and assignment (not published separately)", "kind": "assignment", "max": 13, "known": False},
                {"id": "final", "name": "Final exam", "kind": "final", "max": 40, "known": False},
                {"id": "att", "name": "Attendance marks (used as absence)", "kind": "other", "max": 7, "known": False},
            ],
            "lab": [
                {"id": "perf", "name": "Lab performance", "kind": "lab", "max": 25, "known": True},
                {"id": "report", "name": "Lab reports", "kind": "lab", "max": 25, "known": True},
                {"id": "final", "name": "Lab final", "kind": "final", "max": 40, "known": False},
                {"id": "att", "name": "Attendance marks (used as absence)", "kind": "other", "max": 10, "known": False},
            ],
        },
        "fields": {"theory": ["ct", "mid", "final"], "lab": ["perf", "report", "final"]},
        "courses": [list(c) for c in courses],
        "terms": list(order),
        "records": records,
    }


def nebraska(path):
    check_md5(path, "nebraska")
    d = pd.read_excel(path)
    say(f"nebraska: {len(d)} records of {d.StudentID.nunique()} students, none left out")
    records = []
    for n, r in enumerate(d.itertuples(), start=1):
        records.append([n, n - 1, n, 0, 0, num(r.Attendance), num(r.Quiz), num(r.Project), num(r.Midterm), num(r.Final), num(r.FinalGrade)])
    return {
        "id": "nebraska",
        "university": "University of Nebraska at Omaha",
        "country": "United States",
        "short": "Nebraska",
        "prefix": "N",
        "subject": "Supply chain management, seven sections of one course",
        "authors": "Chen, C.",
        "year": 2025,
        "title": "Anonymized dataset for class time and academic performance study",
        "doi": "10.5281/zenodo.15768314",
        "licence": "CC BY 4.0",
        "licenceUrl": "https://creativecommons.org/licenses/by/4.0/",
        "md5": MD5["nebraska"],
        "published": {"records": int(len(d)), "students": int(d.StudentID.nunique())},
        "changes": "All 192 published records are used. They are renumbered, and gender, programme, year and participation are left out. The maximum of the quizzes is not stated; 25 marks is assumed, which makes the parts add up to 100.",
        "schemes": {
            "course": [
                {"id": "quiz", "name": "Quizzes (maximum assumed)", "kind": "quiz", "max": 25, "known": True},
                {"id": "project", "name": "Project", "kind": "project", "max": 15, "known": True},
                {"id": "mid", "name": "Midterm exam", "kind": "midterm", "max": 25, "known": True},
                {"id": "final", "name": "Final exam", "kind": "final", "max": 25, "known": False},
                {"id": "att", "name": "Attendance marks (used as absence)", "kind": "other", "max": 10, "known": False},
            ]
        },
        "fields": {"course": ["quiz", "project", "mid", "final"]},
        "courses": [["SCM", "Supply Chain Management", "course"]],
        "terms": ["Not stated"],
        "records": records,
    }


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    sets = [daffodil(sys.argv[1]), nebraska(sys.argv[2])]
    lines = [
        "// ---------------------------------------------------------------------------",
        "// Real, anonymised student records used to test the predictions.",
        "// Generated by data/prepare_records.py from the published files: do not edit by hand.",
        "//",
    ]
    for s in sets:
        lines += [f"// {s['university']}, {s['country']}: {len(s['records'])} records.", f"//   {s['authors']} ({s['year']}). Zenodo. https://doi.org/{s['doi']}  Licence: {s['licence']}", f"//   Changes: {s['changes']}"]
    lines += [
        "//",
        "// One record: [number, row in the published file, student, course, term, attendance mark, ...marks (see `fields`), final mark]",
        "// ---------------------------------------------------------------------------",
        "export default [",
    ]
    for s in sets:
        records = s.pop("records")
        head = json.dumps(s, ensure_ascii=False)[:-1]
        rows = ",\n".join("  " + json.dumps(r, separators=(",", ":")) for r in records)
        lines.append(f"{head}, \"records\": [\n{rows}\n]}},")
    lines.append("];")
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    say(f"wrote {OUT} ({OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
