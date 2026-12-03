-- Exchange rates, kept by head office. Each currency's rate is how many
-- Rwandan francs one unit of it is worth (1 USD = 1,450 RWF). Customers can
-- see prices in any active one; the menu and orders stay in RWF.
CREATE TABLE exchange_rates (
  code CHAR(3) NOT NULL,
  rwf_per_unit DECIMAL(20,8) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (code),
  CONSTRAINT fk_exchange_rates_updated_by FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT chk_exchange_rates_rate CHECK (rwf_per_unit > 0),
  CONSTRAINT chk_exchange_rates_code CHECK (code <> 'RWF')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
