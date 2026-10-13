-- Egy munkamenetnek egyszerre legfeljebb egy függő (még fel nem dolgozott) mentése lehet: két gyors kattintásból
-- így nem lesz két mentés (az adatbázis maga utasítja el a másodikat).
CREATE UNIQUE INDEX IF NOT EXISTS card_orders_one_pending ON card_orders (sid) WHERE status = 'pending';
