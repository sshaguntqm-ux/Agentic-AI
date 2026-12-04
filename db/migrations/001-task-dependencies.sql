-- Adds task dependencies, durations and assignees to an existing database.
-- Run once. Only adds a table and two empty columns; no existing data is changed.
-- MySQL Workbench: open and execute. Command line: mysql -u <user> -p < this-file

USE smart_task_manager;

ALTER TABLE tasks
  ADD COLUMN duration_days INT NULL,
  ADD COLUMN assignee VARCHAR(100) NULL;

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id INT NOT NULL,
  depends_on_task_id INT NOT NULL,
  PRIMARY KEY (task_id, depends_on_task_id),
  CONSTRAINT fk_dependency_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT fk_dependency_prerequisite FOREIGN KEY (depends_on_task_id) REFERENCES tasks(id) ON DELETE CASCADE
);
