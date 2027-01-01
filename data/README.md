# The real student records

SPGP's predictions are tested on real, anonymous course records that two university lecturers published on
[Zenodo](https://zenodo.org/). The records carry no names. They are in `src/data/realRecords.data.js` and, after
`npm run db:setup`, in MySQL (tables `real_datasets`, `real_items`, `real_records` and `real_marks`).

| | Daffodil International University, Bangladesh | University of Nebraska at Omaha, United States |
|---|---|---|
| Author | S. M. Monowar Kayser (2025) | Corrine Chen (2025) |
| Source | <https://doi.org/10.5281/zenodo.17467667> | <https://doi.org/10.5281/zenodo.15768314> |
| Licence | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Published | 755 records of 450 students | 192 records of 192 students |
| Used | 679 records of 419 students | all |
| MD5 of the file | `862a1f14653dee3949a50476ccdb2e27` | `ce13a4b34b5425fe79ab768974cfe82a` |

**What was changed.** The records are renumbered (`D1` to `D679`, `N1` to `N192`), and the publishers' student codes are
replaced by plain numbers. From Daffodil, 76 records are left out: 8 lack a mark that the engine needs, 34 are from a
section whose report marks exceed the stated maximum, and 34 are graded "incomplete". From Nebraska, gender, programme,
year and participation are left out; the maximum of the quizzes is not stated, and 25 marks is assumed, because the parts
then add up to 100. The marks themselves are as published.

**Repeat it.** Download the two files from Zenodo and run
`python data/prepare_records.py <daffodil.csv> <nebraska.xlsx>` (needs `pandas` and `openpyxl`). The script checks the
MD5 sums, prints how many records it leaves out and why, and writes the same module again.
`npm run evaluate` prints the results of the test. To compare the engine with trained models on the same records, run
`npm run evaluate -- --csv results.csv` and then `python data/compare_models.py results.csv` (needs `pandas` and
`scikit-learn`; about a minute).

The MIT licence of this project covers its code. The records stay under CC BY 4.0: whoever uses them must name the
authors above.

A third dataset in the project's report, from the University of Granada
(<https://doi.org/10.5281/zenodo.23403842>), is licensed CC BY-NC-ND 4.0. It may be analysed but not shared in a changed
form, so it is **not** part of this repository.
