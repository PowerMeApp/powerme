ALTER TABLE tariff_periods ADD COLUMN site_id bigint REFERENCES sites(id);
CREATE INDEX tariff_periods_site_id_idx ON tariff_periods(site_id);
ALTER TABLE tariff_periods DROP CONSTRAINT tariff_periods_operator_band_range_key;
ALTER TABLE tariff_periods ADD CONSTRAINT tariff_periods_operator_band_range_key
  UNIQUE NULLS NOT DISTINCT (operator_id, site_id, band, time_start, time_end, effective_from);
