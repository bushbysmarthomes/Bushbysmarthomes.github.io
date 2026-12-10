# Bushby 3D model engine files

`engine-<version>.txt` is the shared 3D model engine (Engine 3.0), the same for every home. It holds no home's
details: each hub keeps its own parts (`parts.json` in its model folder) and builds `home.html` from the two.

The status page sends the version and the file's md5 (`app/status/hub-files.json`: `engine`, `engine_md5`) to
`script.bushby_update_engine` (`app/pi/bushby_updates.yaml`), which downloads the file from here, checks it and
rebuilds the page. Keep old versions here: a hub may still need them.

To publish a new engine: raise `window.__bzEngine` in the engine, copy it here as `engine-<version>.txt` (plain text, so the site serves it byte for byte; .html pages get a copyright line added on the way), then set
`engine`, `engine_md5` and `engine_notes` in hub-files.json. No street addresses or customer names in the file.
