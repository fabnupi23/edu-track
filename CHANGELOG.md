# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-11

### Added

- Exact grading engine (`@edutrack/grading`): fixed-point units, BigInt ratios, current and
  projected modes, excused work, configurable scale and passing percentage, statistics.
- Accounts without self-registration: administrator-issued one-time activation links,
  argon2id passwords, rotating refresh tokens with reuse detection, deactivation.
- Terms (draft → open → closed) with readiness checks and frozen final grades.
- Subjects, course sections with capacity, enrollment and withdrawal.
- Weighted grading schemes, activities (draft → published → released) and a spreadsheet-style
  gradebook with atomic batch saves, optimistic concurrency per cell and required reasons for
  changes to released grades.
- Append-only grade change history enforced by a database trigger.
- Student progress and printable report cards based on released grades only.
- Course reports (distribution, at-risk students, per-activity statistics) and CSV export
  protected against formula injection.
- Role-based dashboards for administrators, teachers and students.
- OpenAPI 3.1 document and Swagger UI.
- Docker images, docker compose stack, GitHub Actions CI with Playwright and a compose smoke
  test.
