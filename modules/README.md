# External Application Modules

Drop application manifests as `modules/<app-name>/app.json`, or point `OVF_MODULES_DIR` at an external directory of application manifests.

`AppRegistry::load_manifests_from_dir` loads every `<dir>/app.json`, validates dependency order topologically, rejects circular dependencies, and registers all DocTypes dynamically without modifying the core framework.

Domain-specific business applications (such as ERP Accounting and HRM) live in separate repositories (for example `OpenViet-ERP`) that depend on `OpenViet-Framework`.

