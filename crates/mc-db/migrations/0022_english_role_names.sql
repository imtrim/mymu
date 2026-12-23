-- The built-in roles were first created with Russian names.
UPDATE roles SET name = 'Administrator'
WHERE name = U&'\0410\0434\043C\0438\043D\0438\0441\0442\0440\0430\0442\043E\0440' AND NOT is_everyone;

UPDATE roles SET name = 'Uploader'
WHERE name = U&'\0417\0430\0433\0440\0443\0437\0447\0438\043A' AND NOT is_everyone;
