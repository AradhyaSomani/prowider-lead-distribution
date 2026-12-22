-- Adds the starting data once. Existing rows (quotas, rotation) are left alone.

INSERT INTO services (id, name) VALUES
  (1, 'Service 1'), (2, 'Service 2'), (3, 'Service 3')
ON CONFLICT DO NOTHING;

INSERT INTO providers (id, name, email)
SELECT n, 'Provider ' || n, 'provider' || n || '@example.com' FROM generate_series(1, 8) AS n
ON CONFLICT DO NOTHING;

-- Providers 1-4 offer Services 1 and 3. Providers 5-8 offer Services 2 and 3.
INSERT INTO provider_services (provider_id, service_id)
SELECT n, CASE WHEN n <= 4 THEN 1 ELSE 2 END FROM generate_series(1, 8) AS n
UNION ALL
SELECT n, 3 FROM generate_series(1, 8) AS n
ON CONFLICT DO NOTHING;

INSERT INTO allocation_rules (service_id, provider_id, kind, position) VALUES
  (1, 1, 'mandatory', 1), (1, 2, 'rotating', 1), (1, 3, 'rotating', 2), (1, 4, 'rotating', 3),
  (2, 5, 'mandatory', 1), (2, 6, 'rotating', 1), (2, 7, 'rotating', 2), (2, 8, 'rotating', 3),
  (3, 1, 'mandatory', 1), (3, 4, 'mandatory', 2),
  (3, 2, 'rotating', 1), (3, 3, 'rotating', 2), (3, 5, 'rotating', 3),
  (3, 6, 'rotating', 4), (3, 7, 'rotating', 5), (3, 8, 'rotating', 6)
ON CONFLICT DO NOTHING;

INSERT INTO app_settings (id) VALUES (true) ON CONFLICT DO NOTHING;
