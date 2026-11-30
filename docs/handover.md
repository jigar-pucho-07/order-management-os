# Handover check · demo · 2026-11-30

pucho-os 5.1.2 · `C:\Users\ehsuser\Desktop\pucho claude projects\nov_2026\Order Management OS\pucho-order-os`

- WARN SKILL MODIFIED — 8 file(s) differ from the packed v5.1.2: SKILL.md (edited), project details.zip (added), project details/Real estate sales os/PROJECT_WORKFLOW_GUIDE.md (added), project details/Real estate sales os/real-estate-sales-os-workflow-credits.pdf (added), project details/Realestate lead management os(primely os)/PROJECT_WORKFLOW_GUIDE.md (added), project details/Realestate lead management os(primely os)/Prime-Realty-OS-Workflow-Credits.pdf (added), project details/lead manage os/WORKFLOW_CREDITS.pdf (added), project details/lead manage os/WORKFLOW_DOCUMENTATION.md (added).  The skill is read-only (SKILL.md rule 11); restore the uploaded skill: delete the skill folder and re-install it — do not unzip over an older copy.
- FAIL H5 drift: 24 generated file(s) edited by hand — app/next.config.js, app/package-lock.json, app/package.json, app/src/components/DataTable.jsx
- FAIL H13 README.md is older than its inputs — a file it is built from (os.yaml, app/src, app/db, workflows, docs/estimate.md or docs/security.md) or a folder it lists changed since it was written; regenerate it with docs_readme.py (every kit step does)
- ok H1 stamp: scaffolded by pucho-os 5.1.2, this kit is 5.1.2
- ok H2 clean tree
- ok H3 repo root is the scaffold output (no os.yaml / .git in the parent folder)
- ok H4 CLAUDE.md: names the real skill path
- ok H4 README.md: names the real skill path
- ok H6 ui_check desktop: evidence/ui-check/report.json present
- ok H6 ui_check desktop ran on 2026-11-30, scaffold is from 2026-11-30
- ok H6 ui_check desktop: 579 passed · 0 failed
- ok H6 ui_check mobile: evidence/ui-check-mobile/report.json present
- ok H6 ui_check mobile ran on 2026-11-30, scaffold is from 2026-11-30
- ok H6 ui_check mobile: 538 passed · 0 failed
- ok H6 validate_inputs: evidence/validate-inputs/report.json present — the OS declares v4.9 rules on orders, calls, activity, tasks…
- ok H6 validate_inputs: 76 passed · 0 failed · 0 not run -> pass (a not-run case is UNVERIFIED, not a pass)
- ok H6 ui_check dark: 577 passed · 0 failed
- ok H6 security_scan: docs/security-scan.json present
- ok H6 security_scan (demo): C0 H0 M1 L4
- ok H6 security_scan ran at stage demo, handover is demo
- ok H6 evidence/check.txt (output of `npm run check`) present — `cd app && npm run check | tee ../evidence/check.txt`
- ok  H11 fresh evidence: every gate output is newer than the newest change to os.yaml / app/src (app/src/context/AuthContext.jsx, 2026-11-30 15:42:36)
- ok H12 deploy folder: deploy/deploy-ready.zip + build-report.json present
- ok H12 app zip carries no secrets / build output (181 files)
- ok H12 app zip has a Dockerfile that EXPOSEs 80 with LF line endings
- ok H12 deploy-ready.zip passes the upload check (build_deploy --check-zip)
- ok H12 no other upload zip beside it (rule 13: deploy-ready.zip is the only App Zip File)
- ok H12 the zipped app was type-checked (pass)
- ok H12 env file deploy/pucho-order-os.env present
- ok H12 env file is clean (KEY=value only, no #, no duplicate key, PORT=80, required keys set)
- ok H12 env file has fresh production secrets (none equal app/.env)
- ok H12 flows carry the right token (2 flows): the app-called ones read it from the call, the others carry the env file's INBOUND_TOKEN
- ok H12 no inbound token in workflows/ (committed to git)
- ok H12 the deploy env and flow files (they carry the token) are not tracked by git
- ok H12 .gitignore ignores the deploy env and flow files
- ok H12 deploy/flows has one file per declared flow (2 of 2)
- ok H12 each flow file's name / displayName is its Studio title (oskit.flow_title)
- ok H12 every flow file passed the Pucho Studio format check (registered @puchoaistudio pieces, versions, actions; schemaVersion 7)
- ok H12 pucho-order-os-schema.sql present and carries no data (a real client loads it)
- ok H12 the deploy folder is newer than the newest change to os.yaml / app/src / app/db / workflows
- ok H14 user guide: docs/pucho-order-os-user-guide.pdf present and newer than its inputs (same copy in deploy/docs/)
- ok H14 credit report: docs/pucho-order-os-credit-report.pdf present and newer than its inputs (same copy in deploy/docs/)
- ok H7 .env.example lists every variable the kernel reads
- ok H7 app/.env is not tracked by git
- ok H8 flow DELIVERY: JSON + CHECKLIST
- ok H8 flow SEED_DATA: JSON + CHECKLIST
- ok H9 docs/estimate.md present
- ok H9 docs/security.md with a Known-broken list
- ok H10 no retired kernel file in the tree

**REFUSED** — 2 failure(s), 46 check(s) ok · SKILL MODIFIED (warning)
