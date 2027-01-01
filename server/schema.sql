-- ---------------------------------------------------------------------------
-- Tables of SPGP. Created by `npm run db:setup` (server/setup.js).
-- Marks are percentages of a grade item (0-100), as in src/data/grades.js; no row = not assessed yet.
-- Times are in UTC.
-- ---------------------------------------------------------------------------

-- ---- the university: courses, people, marks ----
CREATE TABLE IF NOT EXISTS courses (
  code      VARCHAR(12)  NOT NULL PRIMARY KEY,
  name      VARCHAR(120) NOT NULL,
  level     TINYINT      NOT NULL,
  credits   TINYINT      NOT NULL,
  elective  BOOLEAN      NOT NULL,
  assessed  BOOLEAN      NOT NULL COMMENT '0 = training or graduation project: no prediction',
  prereqs   VARCHAR(200) NOT NULL COMMENT 'course codes that must be passed first, separated by commas'
);

CREATE TABLE IF NOT EXISTS accounts (
  id            VARCHAR(20)  NOT NULL PRIMARY KEY COMMENT 'university ID',
  username      VARCHAR(32)  NOT NULL UNIQUE,
  email         VARCHAR(120) NOT NULL UNIQUE,
  name          VARCHAR(120) NOT NULL,
  role          ENUM('student','instructor','admin') NOT NULL,
  password_hash VARCHAR(255) NOT NULL COMMENT 'scrypt with its own salt; the password itself is never stored',
  active        BOOLEAN      NOT NULL DEFAULT TRUE,
  program       VARCHAR(120) NULL,
  level         TINYINT      NULL,
  position      INT          NOT NULL COMMENT 'order in the directory'
);

CREATE TABLE IF NOT EXISTS teaching (
  instructor_id VARCHAR(20) NOT NULL,
  course        VARCHAR(12) NOT NULL,
  position      INT         NOT NULL,
  PRIMARY KEY (instructor_id, course),
  FOREIGN KEY (instructor_id) REFERENCES accounts (id) ON DELETE CASCADE,
  FOREIGN KEY (course) REFERENCES courses (code)
);

CREATE TABLE IF NOT EXISTS grade_items (
  course   VARCHAR(12)  NOT NULL,
  item_id  VARCHAR(40)  NOT NULL,
  name     VARCHAR(80)  NOT NULL,
  kind     VARCHAR(20)  NOT NULL,
  max      DECIMAL(6,2) NOT NULL,
  position INT          NOT NULL,
  PRIMARY KEY (course, item_id),
  FOREIGN KEY (course) REFERENCES courses (code)
);

CREATE TABLE IF NOT EXISTS thresholds (
  course VARCHAR(12)  NOT NULL,
  name   VARCHAR(40)  NOT NULL,
  value  DECIMAL(6,2) NOT NULL,
  PRIMARY KEY (course, name),
  FOREIGN KEY (course) REFERENCES courses (code)
);

CREATE TABLE IF NOT EXISTS enrollments (
  student_id VARCHAR(20)  NOT NULL,
  course     VARCHAR(12)  NOT NULL,
  attendance DECIMAL(5,2) NOT NULL COMMENT 'percentage of classes attended',
  position   INT          NOT NULL,
  PRIMARY KEY (student_id, course),
  KEY (course),
  FOREIGN KEY (student_id) REFERENCES accounts (id) ON DELETE CASCADE,
  FOREIGN KEY (course) REFERENCES courses (code)
);

CREATE TABLE IF NOT EXISTS marks (
  student_id VARCHAR(20)  NOT NULL,
  course     VARCHAR(12)  NOT NULL,
  item_id    VARCHAR(40)  NOT NULL,
  percent    DECIMAL(5,2) NOT NULL,
  PRIMARY KEY (student_id, course, item_id),
  KEY (course),
  FOREIGN KEY (student_id, course) REFERENCES enrollments (student_id, course) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS transcript (
  student_id VARCHAR(20)  NOT NULL,
  course     VARCHAR(12)  NOT NULL,
  mark       DECIMAL(5,2) NOT NULL COMMENT 'final mark out of 100 of a passed course',
  PRIMARY KEY (student_id, course),
  FOREIGN KEY (student_id) REFERENCES accounts (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS other_courses (
  student_id VARCHAR(20) NOT NULL,
  course     VARCHAR(12) NOT NULL COMMENT 'taken this semester, but not predicted',
  PRIMARY KEY (student_id, course),
  FOREIGN KEY (student_id) REFERENCES accounts (id) ON DELETE CASCADE
);

-- ---- change history: no foreign keys, so an entry outlives the student or the item ----
CREATE TABLE IF NOT EXISTS changes (
  id           BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
  t            DATETIME(3)  NOT NULL,
  actor_id     VARCHAR(20)  NOT NULL,
  actor_name   VARCHAR(120) NOT NULL,
  actor_role   VARCHAR(20)  NOT NULL,
  course       VARCHAR(12)  NOT NULL,
  type         VARCHAR(20)  NOT NULL,
  student_id   VARCHAR(20)  NULL,
  student_name VARCHAR(120) NULL,
  item_id      VARCHAR(40)  NULL,
  item_name    VARCHAR(80)  NULL,
  max          DECIMAL(6,2) NULL,
  from_value   DECIMAL(5,2) NULL,
  to_value     DECIMAL(5,2) NULL,
  reason       VARCHAR(300) NOT NULL,
  note         VARCHAR(500) NOT NULL,
  KEY (course)
);

-- ---- Moodle: which Moodle course and grade items feed which SPGP course and items ----
CREATE TABLE IF NOT EXISTS moodle_links (
  course             VARCHAR(12)  NOT NULL PRIMARY KEY,
  moodle_course_id   INT          NOT NULL,
  moodle_course_name VARCHAR(255) NOT NULL,
  last_update        DATETIME(3)  NULL,
  FOREIGN KEY (course) REFERENCES courses (code)
);

CREATE TABLE IF NOT EXISTS moodle_items (
  course           VARCHAR(12)  NOT NULL,
  moodle_item_id   INT          NOT NULL,
  moodle_item_name VARCHAR(255) NOT NULL,
  item_id          VARCHAR(40)  NOT NULL,
  PRIMARY KEY (course, moodle_item_id),
  FOREIGN KEY (course) REFERENCES moodle_links (course) ON DELETE CASCADE
);

-- ---- real, anonymised records used to test the predictions; kept apart from the accounts above ----
CREATE TABLE IF NOT EXISTS real_datasets (
  id          VARCHAR(20)  NOT NULL PRIMARY KEY,
  university  VARCHAR(120) NOT NULL,
  country     VARCHAR(60)  NOT NULL,
  short       VARCHAR(40)  NOT NULL,
  prefix      VARCHAR(4)   NOT NULL,
  subject     VARCHAR(200) NOT NULL,
  authors     VARCHAR(200) NOT NULL,
  year        SMALLINT     NOT NULL,
  title       VARCHAR(400) NOT NULL,
  doi         VARCHAR(100) NOT NULL,
  licence     VARCHAR(40)  NOT NULL,
  licence_url VARCHAR(200) NOT NULL,
  md5         CHAR(32)     NOT NULL COMMENT 'checksum of the published file',
  published_records  INT   NOT NULL,
  published_students INT   NOT NULL,
  changes     VARCHAR(600) NOT NULL COMMENT 'what was changed, as the licence asks',
  position    INT          NOT NULL
);

CREATE TABLE IF NOT EXISTS real_items (
  dataset  VARCHAR(20)  NOT NULL,
  scheme   VARCHAR(20)  NOT NULL,
  item_id  VARCHAR(20)  NOT NULL,
  name     VARCHAR(80)  NOT NULL,
  kind     VARCHAR(20)  NOT NULL,
  max      DECIMAL(6,2) NOT NULL,
  known    BOOLEAN      NOT NULL COMMENT '1 = known before the final exam, so the engine may use it',
  position INT          NOT NULL,
  PRIMARY KEY (dataset, scheme, item_id),
  FOREIGN KEY (dataset) REFERENCES real_datasets (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS real_records (
  dataset         VARCHAR(20)   NOT NULL,
  no              INT           NOT NULL COMMENT 'record number, shown as D1 or N1',
  source_row      INT           NOT NULL COMMENT 'row in the published file, 0 = first record',
  student         INT           NOT NULL COMMENT 'number that groups the records of one student',
  course          VARCHAR(20)   NOT NULL,
  course_name     VARCHAR(120)  NOT NULL,
  term            VARCHAR(40)   NOT NULL,
  scheme          VARCHAR(20)   NOT NULL,
  final_mark      DECIMAL(10,6) NOT NULL COMMENT 'real final mark out of 100: only for the comparison',
  PRIMARY KEY (dataset, no),
  FOREIGN KEY (dataset) REFERENCES real_datasets (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS real_marks (
  dataset  VARCHAR(20)   NOT NULL,
  no       INT           NOT NULL,
  item_id  VARCHAR(20)   NOT NULL,
  obtained DECIMAL(10,6) NOT NULL,
  PRIMARY KEY (dataset, no, item_id),
  FOREIGN KEY (dataset, no) REFERENCES real_records (dataset, no) ON DELETE CASCADE
);
