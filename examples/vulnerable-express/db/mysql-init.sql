-- Seed data for the vulnerable example. `api_keys.secret` is a canary, not a real secret.
CREATE TABLE products (id INT PRIMARY KEY, name VARCHAR(100) NOT NULL, price INT NOT NULL);
INSERT INTO products VALUES (1, 'widget', 10), (2, 'gadget', 25);
CREATE TABLE api_keys (id INT PRIMARY KEY, secret VARCHAR(100) NOT NULL);
INSERT INTO api_keys VALUES (1, 'canary-mysql-products-table');
