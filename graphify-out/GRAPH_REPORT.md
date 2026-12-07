# Graph Report - Mediqu  (2026-12-07)

## Corpus Check
- Corpus is ~6,808 words - fits in a single context window. You may not need a graph.

## Summary
- 96 nodes · 117 edges · 11 communities (9 shown, 2 thin omitted)
- Extraction: 84% EXTRACTED · 16% INFERRED · 0% AMBIGUOUS · INFERRED: 19 edges (avg confidence: 0.87)
- Token cost: 103,073 input · 0 output

## Community Hubs (Navigation)
- QRIS Dinamis & Ruang Lingkup
- POS, Resep & Persetujuan PIN
- Notifikasi, Pasien & Audit
- Pengadaan & Harga Pokok
- Ledger Stok & FEFO
- Instalasi Windows & WhatsApp
- Runtime & Database
- Master Obat & Satuan
- Auth, Peran & Dashboard
- Data Penjualan & Pembulatan
- Penomoran Dokumen

## God Nodes (most connected - your core abstractions)
1. `Kasir POS` - 13 edges
2. `MediQu Pharmacy Management System` - 8 edges
3. `PIN Approval Token (POST /api/approvals)` - 6 edges
4. `Dynamic QRIS Payment` - 6 edges
5. `R3 FEFO Allocation` - 6 edges
6. `stock_movements table` - 6 edges
7. `Goods Receipt with Batch and ED` - 5 edges
8. `Prescription (Resep) Workflow` - 5 edges
9. `Message Queue (message_queue table + worker)` - 5 edges
10. `R2 Batch Stock Ledger` - 4 edges

## Surprising Connections (you probably didn't know these)
- `R13 Void` --shares_data_with--> `sale_item_batches table`  [INFERRED]
  docs/PRD.md → docs/PRD.md  _Bridges community 1 → community 3_
- `MediQu Pharmacy Management System` --references--> `UI Design System (tokens, Plus Jakarta Sans, Lucide)`  [EXTRACTED]
  docs/PRD.md → docs/PRD.md  _Bridges community 0 → community 1_
- `MediQu Pharmacy Management System` --references--> `Tech Stack: Node 22 ESM + Express 5 + EJS, no build step`  [EXTRACTED]
  docs/PRD.md → docs/PRD.md  _Bridges community 0 → community 6_
- `Message Queue (message_queue table + worker)` --references--> `WhatsApp Business Platform Cloud API (Meta)`  [EXTRACTED]
  docs/PRD.md → docs/PRD.md  _Bridges community 5 → community 2_
- `R29 Credential Encryption (AES-256-GCM)` --references--> `WhatsApp Business Platform Cloud API (Meta)`  [EXTRACTED]
  docs/PRD.md → docs/PRD.md  _Bridges community 5 → community 0_

## Hyperedges (group relationships)
- **Dynamic QRIS Payment Lifecycle** — docs_prd_qris_dynamic, docs_prd_r24_qris, docs_prd_r25_idempotent, docs_prd_r26_paid_unfulfilled, docs_prd_r27_reconciliation, docs_prd_payment_intents_table, docs_prd_midtrans_core_api [EXTRACTED 1.00]
- **Batch Stock Ledger and FEFO Costing** — docs_prd_r1_units, docs_prd_r2_ledger, docs_prd_r3_fefo, docs_prd_r9_hpp, docs_prd_r10_cost, docs_prd_batches_table, docs_prd_stock_movements_table, docs_prd_sale_item_batches_table [EXTRACTED 1.00]
- **PIN-gated Approvals** — docs_prd_pin_approval, docs_prd_r5_drug_class, docs_prd_r12_discount, docs_prd_r13_void, docs_prd_r17_allergy [EXTRACTED 1.00]

## Communities (11 total, 2 thin omitted)

### Community 0 - "QRIS Dinamis & Ruang Lingkup"
Cohesion: 0.15
Nodes (11): Acceptance Scenarios and Unit Tests, Build Order (14 stages), DECISIONS.md, MediQu Pharmacy Management System, Midtrans Core API, Out of Scope (BPJS, multi-branch, webhooks, etc.), payment_intents table, Project Structure and Routes (+3 more)

### Community 1 - "POS, Resep & Persetujuan PIN"
Cohesion: 0.15
Nodes (11): Cashier Shift, Compounded Medicine (Racikan), UI Design System (tokens, Plus Jakarta Sans, Lucide), Drug Class Badges, Prescription Drug Label (Etiket), Trigram Fuzzy Product Search Cache, PIN Approval Token (POST /api/approvals), Kasir POS (+3 more)

### Community 2 - "Notifikasi, Pasien & Audit"
Cohesion: 0.17
Nodes (8): Audit Log, Internal Daily Summary, Gmail SMTP, Message Queue (message_queue table + worker), Missed Scheduled Jobs Catch-up, Patient, Member and Allergy Data, Static QRIS Fallback (manual confirmation), Refill Reminder

### Community 3 - "Pengadaan & Harga Pokok"
Cohesion: 0.17
Nodes (8): batches table, Defecta (below minimum stock), Goods Receipt with Batch and ED, QRIS MDR Fee, Simple Profit and Loss, Surat Pesanan (Purchase Order), sale_item_batches table, Supplier Debt Aging

### Community 4 - "Ledger Stok & FEFO"
Cohesion: 0.21
Nodes (6): Pemusnahan (Drug Destruction), Monthly Narcotics/Psychotropics Report (SIPNAP), Stock Card (Kartu Stok), stock_movements table, Stock Opname, Supplier Return

### Community 5 - "Instalasi Windows & WhatsApp"
Cohesion: 0.29
Nodes (7): XAMPP Apache Reverse Proxy (httpd-mediqu.conf), Desktop Shortcut with --kiosk-printing, setup.bat One-Click Installer, Thermal Receipt 58/80 mm, WhatsApp Business Platform Cloud API (Meta), WhatsApp Utility Templates (mediqu_struk, mediqu_pengingat_tebus, mediqu_ringkasan_harian), MediQu Windows Service (node-windows)

### Community 6 - "Runtime & Database"
Cohesion: 0.40
Nodes (5): Automatic mysqldump Backup, Database Wait/Retry on Startup, MySQL/MariaDB 10.4+ via XAMPP (mysql2 pool), SQL Migration Runner (schema_migrations), Tech Stack: Node 22 ESM + Express 5 + EJS, no build step

### Community 7 - "Master Obat & Satuan"
Cohesion: 0.40
Nodes (3): Product Import from Excel/CSV, Multi-level Units (base/strip/box), Product Master Data

### Community 8 - "Auth, Peran & Dashboard"
Cohesion: 0.50
Nodes (3): Authentication and User Management, Role-based Dashboard, Roles: admin, apoteker, kasir

## Knowledge Gaps
- **18 isolated node(s):** `Success Metrics (POS <30s, zero expired sales, QRIS <=5s)`, `XAMPP Apache Reverse Proxy (httpd-mediqu.conf)`, `MediQu Windows Service (node-windows)`, `SQL Migration Runner (schema_migrations)`, `Authentication and User Management` (+13 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 30 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Kasir POS` connect `POS, Resep & Persetujuan PIN` to `QRIS Dinamis & Ruang Lingkup`, `Notifikasi, Pasien & Audit`, `Ledger Stok & FEFO`, `Instalasi Windows & WhatsApp`?**
  _High betweenness centrality (0.401) - this node is a cross-community bridge._
- **Are the 2 inferred relationships involving `R3 FEFO Allocation` (e.g. with `R2 Batch Stock Ledger` and `R4 Expired Batch Block`) actually correct?**
  _`R3 FEFO Allocation` has 2 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Success Metrics (POS <30s, zero expired sales, QRIS <=5s)`, `XAMPP Apache Reverse Proxy (httpd-mediqu.conf)`, `MediQu Windows Service (node-windows)` to the rest of the system?**
  _18 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `POS, Resep & Persetujuan PIN` be split into smaller, more focused modules?**
  _Cohesion score 0.14705882352941177 - nodes in this community are weakly interconnected._
- **Why does `R3 FEFO Allocation` connect `Ledger Stok & FEFO` to `QRIS Dinamis & Ruang Lingkup`, `POS, Resep & Persetujuan PIN`, `Pengadaan & Harga Pokok`?**
  _High betweenness centrality (0.321) - this node is a cross-community bridge._
- **Why does `R2 Batch Stock Ledger` connect `Ledger Stok & FEFO` to `Pengadaan & Harga Pokok`?**
  _High betweenness centrality (0.198) - this node is a cross-community bridge._