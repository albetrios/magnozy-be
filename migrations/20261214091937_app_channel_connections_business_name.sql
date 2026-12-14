-- Migration: app_channel_connections_business_name
-- Created: 2026-12-14T09:19:37.683Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-remainder-2026-12-14-atct, ROUTE row R1 (routes-final.md § 1, 1-D1, 1C1; decisions D5,
-- D10): a Meta connection keeps its business portfolio's name as Meta last answered it, so Settings ›
-- Connected accounts and the connect result can say which business a connection belongs to.
--
--   app.channel_connections.business_name   VARCHAR(200), nullable — Meta's portfolio name, trimmed and cut
--                                            to 200 characters; written at connect and at each token check;
--                                            NULL until known; a refused or empty read keeps it
--
-- Expand-only: an added nullable column without a default is a catalog-only change (no table rewrite, no
-- fill — older connections fill at their next token check). The previous release, which knows no
-- business_name, keeps writing its rows and the column stays NULL. No index, no constraint (the length is the
-- type's), the organization policy unchanged.

ALTER TABLE app.channel_connections
  ADD COLUMN IF NOT EXISTS business_name VARCHAR(200);
