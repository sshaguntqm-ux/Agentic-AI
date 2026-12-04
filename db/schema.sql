-- Smart Task Manager schema for MySQL 8.
-- Safe to run on an existing database: nothing is dropped, altered or overwritten.
-- A database created before dependencies were added also needs
-- db/migrations/001-task-dependencies.sql (run once).
-- Open in MySQL Workbench and execute, or: mysql -u <user> -p < db/schema.sql

CREATE DATABASE IF NOT EXISTS smart_task_manager
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

USE smart_task_manager;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  priority ENUM('low', 'medium', 'high') DEFAULT 'medium',
  status ENUM('pending', 'in_progress', 'completed') DEFAULT 'pending',
  due_date DATETIME,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  duration_days INT NULL,
  assignee VARCHAR(100) NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id INT NOT NULL,
  depends_on_task_id INT NOT NULL,
  PRIMARY KEY (task_id, depends_on_task_id),
  CONSTRAINT fk_dependency_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  CONSTRAINT fk_dependency_prerequisite FOREIGN KEY (depends_on_task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agent_logs (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  user_instruction TEXT NOT NULL,
  tool_name VARCHAR(100),
  action_details JSON,
  execution_status VARCHAR(30),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Adds a demo user only when the users table is empty.
INSERT INTO users (name, email)
SELECT 'Demo User', 'demo@example.com'
 WHERE NOT EXISTS (SELECT 1 FROM users);
