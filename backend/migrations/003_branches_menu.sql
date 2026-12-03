-- Branches, their tables and hours; the menu (categories, dishes, options)
-- and what each branch serves of it; and photos (uploads).
-- Money is in whole Rwandan francs (RWF has no cents).

CREATE TABLE branches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(100) NOT NULL,
  -- the branch in addresses: /b/kimironko
  slug VARCHAR(60) NOT NULL,
  address VARCHAR(255) NULL,
  phone VARCHAR(20) NULL,
  latitude DECIMAL(9,6) NULL,
  longitude DECIMAL(9,6) NULL,
  -- the ways customers can order here
  dine_in TINYINT(1) NOT NULL DEFAULT 1,
  pickup TINYINT(1) NOT NULL DEFAULT 1,
  delivery TINYINT(1) NOT NULL DEFAULT 0,
  -- delivery: how far from the branch, for how much, from what order total
  delivery_radius_km DECIMAL(5,2) NULL,
  delivery_fee INT UNSIGNED NOT NULL DEFAULT 0,
  delivery_min_order INT UNSIGNED NOT NULL DEFAULT 0,
  -- how long an order usually takes to prepare, for the customer's estimate
  prep_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 20,
  photo_id BIGINT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  -- staff can stop new orders for a while (a rush, a power cut) without closing the day
  paused_until DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_branches_name (name),
  UNIQUE KEY uq_branches_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Opening hours in local time, one row per opening (a day can have two: lunch and dinner).
-- weekday: 0 Monday … 6 Sunday. A day with no row is closed. closes before opens runs past midnight.
CREATE TABLE branch_hours (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NOT NULL,
  weekday TINYINT UNSIGNED NOT NULL,
  opens TIME NOT NULL,
  closes TIME NOT NULL,
  PRIMARY KEY (id),
  KEY idx_branch_hours_branch (branch_id, weekday),
  CONSTRAINT fk_branch_hours_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT chk_branch_hours_weekday CHECK (weekday <= 6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A branch's tables; each has a QR code that opens the menu already set to it
CREATE TABLE branch_tables (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  branch_id BIGINT UNSIGNED NOT NULL,
  label VARCHAR(40) NOT NULL,
  seats TINYINT UNSIGNED NULL,
  -- the QR code's secret: /t/<qr_key>; a new one retires a stolen or copied code
  qr_key CHAR(16) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_branch_tables_qr (qr_key),
  UNIQUE KEY uq_branch_tables_label (branch_id, label),
  CONSTRAINT fk_branch_tables_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Staff work at one branch; head office and customers at none
ALTER TABLE users
  ADD COLUMN branch_id BIGINT UNSIGNED NULL AFTER status,
  ADD KEY idx_users_branch (branch_id),
  ADD CONSTRAINT fk_users_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL;

-- Photos of dishes and branches. Uploaded first (with a claim token), then
-- attached when the dish or branch is saved; unattached ones go after a day.
CREATE TABLE uploads (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_key CHAR(32) NOT NULL,
  claim_token_hash CHAR(64) NOT NULL,
  storage_file VARCHAR(120) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes INT UNSIGNED NOT NULL,
  uploaded_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attached_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_uploads_public_key (public_key),
  KEY idx_uploads_unattached (attached_at, created_at),
  CONSTRAINT fk_uploads_uploader FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE branches ADD CONSTRAINT fk_branches_photo FOREIGN KEY (photo_id) REFERENCES uploads(id) ON DELETE SET NULL;

-- The menu, shared by every branch
CREATE TABLE menu_categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL,
  -- the picture on its tile (the frontend maps each to an icon)
  icon VARCHAR(20) NOT NULL DEFAULT 'plate',
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_menu_categories_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE dishes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  price INT UNSIGNED NOT NULL,
  photo_id BIGINT UNSIGNED NULL,
  calories SMALLINT UNSIGNED NULL,
  serves TINYINT UNSIGNED NULL,
  is_vegetarian TINYINT(1) NOT NULL DEFAULT 0,
  is_spicy TINYINT(1) NOT NULL DEFAULT 0,
  -- shown first, and in the landing page's featured carousel
  is_featured TINYINT(1) NOT NULL DEFAULT 0,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dishes_name (name),
  KEY idx_dishes_category (category_id, sort_order),
  CONSTRAINT fk_dishes_category FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE RESTRICT,
  CONSTRAINT fk_dishes_photo FOREIGN KEY (photo_id) REFERENCES uploads(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A dish's choices: "Size" (one of Small, Large +1 500), "Extras" (any of …)
CREATE TABLE dish_option_groups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  dish_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  -- at least min_choices and at most max_choices of its choices (1 and 1: pick exactly one)
  min_choices TINYINT UNSIGNED NOT NULL DEFAULT 0,
  max_choices TINYINT UNSIGNED NOT NULL DEFAULT 1,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_dish_option_groups_dish (dish_id, sort_order),
  CONSTRAINT fk_dish_option_groups_dish FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE dish_option_choices (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  group_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(60) NOT NULL,
  -- added to the dish's price (never below zero)
  price_delta INT NOT NULL DEFAULT 0,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_dish_option_choices_group (group_id, sort_order),
  CONSTRAINT fk_dish_option_choices_group FOREIGN KEY (group_id) REFERENCES dish_option_groups(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What a branch does differently: a dish it does not serve, a dish sold out
-- today, or its own price. No row: served, available, at the dish's price.
CREATE TABLE branch_dishes (
  branch_id BIGINT UNSIGNED NOT NULL,
  dish_id BIGINT UNSIGNED NOT NULL,
  is_listed TINYINT(1) NOT NULL DEFAULT 1,
  sold_out TINYINT(1) NOT NULL DEFAULT 0,
  price INT UNSIGNED NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (branch_id, dish_id),
  KEY idx_branch_dishes_dish (dish_id),
  CONSTRAINT fk_branch_dishes_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE CASCADE,
  CONSTRAINT fk_branch_dishes_dish FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE CASCADE,
  CONSTRAINT fk_branch_dishes_user FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
