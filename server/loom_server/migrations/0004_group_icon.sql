-- An uploaded picture, a built-in brand, or a few characters. Empty shows the first letter of the name.
ALTER TABLE loom.channel_group ADD COLUMN icon text NOT NULL DEFAULT '';
