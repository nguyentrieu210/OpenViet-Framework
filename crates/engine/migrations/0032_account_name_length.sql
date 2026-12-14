-- Match the directory's 200 Unicode code points without rewriting any names.
ALTER TABLE ovf.account_name DROP CONSTRAINT account_name_display_name_check,
    ADD CONSTRAINT account_name_display_name_length CHECK (length(display_name) BETWEEN 1 AND 200);
