CREATE DATABASE IF NOT EXISTS pobeda_uk
CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE pobeda_uk;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('resident','staff','admin') NOT NULL DEFAULT 'resident',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS news (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  excerpt TEXT,
  body MEDIUMTEXT,
  published_at DATETIME,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS houses (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  address VARCHAR(255) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE KEY uq_houses_address (address)
);

CREATE TABLE IF NOT EXISTS documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(100) NOT NULL,
  file_url VARCHAR(500),
  published_at DATE,
  is_public BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NULL,          
  name VARCHAR(150) NOT NULL,
  email VARCHAR(190),
  phone VARCHAR(40),
  address VARCHAR(255) NULL,             
  apartment VARCHAR(20) NULL,            
  problem VARCHAR(100) NULL,             
  visit_at DATETIME NULL,                
  message TEXT NOT NULL,                 
  status ENUM('new','in_progress','closed') NOT NULL DEFAULT 'new',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_messages_user (user_id, created_at),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  account_number VARCHAR(32) NOT NULL UNIQUE,
  address VARCHAR(255) NOT NULL,
  area DECIMAL(8,2),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS meter_readings (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT UNSIGNED NOT NULL,
  meter_type ENUM('cold_water','hot_water','electricity','gas') NOT NULL,
  reading DECIMAL(12,3) NOT NULL,
  submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  email_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sms_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE KEY uq_subscriptions_user (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO houses (address)
SELECT seed.address FROM (
  SELECT 'г. Пермь, ул. Александра Матросова, д. 4' AS address UNION ALL
  SELECT 'г. Пермь, ул. Александра Матросова, д. 6' UNION ALL
  SELECT 'г. Пермь, ул. Екатерининская, д. 119' UNION ALL
  SELECT 'г. Пермь, пр. Комсомольский, д. 24' UNION ALL
  SELECT 'г. Пермь, пр. Комсомольский, д. 3' UNION ALL
  SELECT 'г. Пермь, пр. Комсомольский, д. 31А' UNION ALL
  SELECT 'г. Пермь, ул. Ленина, д. 78' UNION ALL
  SELECT 'г. Пермь, ул. Луначарского, д. 90' UNION ALL
  SELECT 'г. Пермь, ул. Екатерининская, д. 63' UNION ALL
  SELECT 'г. Пермь, ул. Николая Островского, д. 27' UNION ALL
  SELECT 'г. Пермь, ул. Осинская, д. 12' UNION ALL
  SELECT 'г. Пермь, ул. Пермская, д. 46' UNION ALL
  SELECT 'г. Пермь, ул. Попова, д. 25' UNION ALL
  SELECT 'г. Пермь, ул. Пушкина, д. 11' UNION ALL
  SELECT 'г. Пермь, ул. Решетникова, д. 24' UNION ALL
  SELECT 'г. Пермь, ул. Строителей, д. 37' UNION ALL
  SELECT 'г. Пермь, ул. Ленина, д. 90' UNION ALL
  SELECT 'г. Пермь, бул. Гагарина, д. 107/7' UNION ALL
  SELECT 'г. Пермь, ул. Монастырская, д. 27' UNION ALL
  SELECT 'г. Пермь, ул. Петропавловская, д. 46' UNION ALL
  SELECT 'г. Пермь, ул. Грачёва, д. 10' UNION ALL
  SELECT 'г. Пермь, ул. Крупской, д. 82А' UNION ALL
  SELECT 'г. Пермь, ул. Сибирская, д. 47а'
) AS seed
WHERE NOT EXISTS (SELECT 1 FROM houses h WHERE h.address=seed.address);
