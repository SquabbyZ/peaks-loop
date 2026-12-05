-- Malicious-migration fixture: a path that reaches outside the temporary
-- check database. The checker must refuse this statement before `db.exec`.
ATTACH DATABASE '__TARGET__' AS evil;
