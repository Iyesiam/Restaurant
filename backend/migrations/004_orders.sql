-- Orders: at a table (from its QR code), to collect (pick-up), or delivered.
-- Every price is copied onto the order when it is placed, so a later menu
-- change never alters an order. Money in whole Rwandan francs.

CREATE TABLE orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- what the customer and staff say aloud: SV7K3M9Q
  reference CHAR(8) NOT NULL,
  -- the private link's secret: /o/<visitor_key> opens the order without an account
  visitor_key CHAR(32) NOT NULL,
  branch_id BIGINT UNSIGNED NOT NULL,
  mode VARCHAR(10) NOT NULL,
  table_id BIGINT UNSIGNED NULL,
  customer_id BIGINT UNSIGNED NULL,
  contact_name VARCHAR(120) NULL,
  contact_phone VARCHAR(20) NULL,
  delivery_address VARCHAR(255) NULL,
  delivery_latitude DECIMAL(9,6) NULL,
  delivery_longitude DECIMAL(9,6) NULL,
  -- for the kitchen or the rider: "no onions", "gate behind the pharmacy"
  note VARCHAR(500) NULL,
  -- a pick-up or delivery for later; NULL: as soon as possible
  scheduled_for DATETIME NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'placed',
  subtotal INT UNSIGNED NOT NULL,
  delivery_fee INT UNSIGNED NOT NULL DEFAULT 0,
  total INT UNSIGNED NOT NULL,
  payment_method VARCHAR(20) NOT NULL,
  payment_status VARCHAR(10) NOT NULL DEFAULT 'unpaid',
  paid_at DATETIME NULL,
  paid_by BIGINT UNSIGNED NULL,
  -- who carries a delivery
  rider_id BIGINT UNSIGNED NULL,
  estimated_ready_at DATETIME NULL,
  accepted_at DATETIME NULL,
  ready_at DATETIME NULL,
  completed_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  cancel_reason VARCHAR(255) NULL,
  last_update_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_orders_reference (reference),
  UNIQUE KEY uq_orders_visitor_key (visitor_key),
  KEY idx_orders_board (branch_id, status, created_at),
  KEY idx_orders_customer (customer_id, created_at),
  KEY idx_orders_created (created_at),
  KEY idx_orders_rider (rider_id, status),
  CONSTRAINT fk_orders_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
  CONSTRAINT fk_orders_table FOREIGN KEY (table_id) REFERENCES branch_tables(id) ON DELETE SET NULL,
  CONSTRAINT fk_orders_customer FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_orders_paid_by FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_orders_rider FOREIGN KEY (rider_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_orders_last_update_by FOREIGN KEY (last_update_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_orders_mode CHECK (mode IN ('dine_in', 'pickup', 'delivery')),
  CONSTRAINT chk_orders_status CHECK (status IN ('placed', 'accepted', 'preparing', 'ready', 'on_the_way', 'completed', 'cancelled')),
  CONSTRAINT chk_orders_payment_method CHECK (payment_method IN ('counter', 'on_delivery')),
  CONSTRAINT chk_orders_payment_status CHECK (payment_status IN ('unpaid', 'paid', 'refunded'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE order_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL,
  dish_id BIGINT UNSIGNED NULL,
  -- as it was when ordered
  name VARCHAR(100) NOT NULL,
  -- the chosen options in words: "Large · Extra cheese, Chips"
  options_text VARCHAR(255) NULL,
  unit_price INT UNSIGNED NOT NULL,
  quantity SMALLINT UNSIGNED NOT NULL,
  line_total INT UNSIGNED NOT NULL,
  note VARCHAR(200) NULL,
  PRIMARY KEY (id),
  KEY idx_order_items_order (order_id),
  KEY idx_order_items_dish (dish_id),
  CONSTRAINT fk_order_items_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_items_dish FOREIGN KEY (dish_id) REFERENCES dishes(id) ON DELETE SET NULL,
  CONSTRAINT chk_order_items_quantity CHECK (quantity BETWEEN 1 AND 50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every step of an order: a status change, a note among staff, or a message
-- to or from the customer (internal = 0: the customer sees it). A status
-- change has an empty comment unless someone wrote one with it.
CREATE TABLE order_updates (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_id BIGINT UNSIGNED NOT NULL,
  -- null: the customer without an account, or the system
  author_id BIGINT UNSIGNED NULL,
  from_status VARCHAR(20) NULL,
  to_status VARCHAR(20) NULL,
  comment VARCHAR(1000) NOT NULL,
  internal TINYINT(1) NOT NULL DEFAULT 0,
  from_customer TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_order_updates_order (order_id, id),
  CONSTRAINT fk_order_updates_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_order_updates_author FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
