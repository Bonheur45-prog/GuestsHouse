# Creates the GuestsHouse database on this computer's PostgreSQL, for running and testing.
# Run in PowerShell from the repository folder:
#   .\scripts\setup-local-db.ps1
# It asks for the password of the "postgres" user you chose when installing PostgreSQL, and
# for a new password for the app's own login. It never saves either password.
#
# What it makes:
#   - login "guestshouse" (NOT a superuser: row-level security does not apply to superusers)
#   - database "guestshouse", owned by that login (for running the app)
#   - login "guestshouse" may create databases, so `npm run test:db` can make its throwaway one

$ErrorActionPreference = 'Stop'

$psql = Get-Command psql -ErrorAction SilentlyContinue
if (-not $psql) {
  $found = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $found) { throw 'psql was not found. Install PostgreSQL 16 first (see docs/run-on-your-pc.md).' }
  $psql = $found.FullName
} else { $psql = $psql.Source }

$admin = Read-Host 'Password of the "postgres" user (from the PostgreSQL installer)' -AsSecureString
$app = Read-Host 'Choose a password for the new "guestshouse" login' -AsSecureString
$plain = { param($s) [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
$adminPw = & $plain $admin
$appPw = & $plain $app
if ($appPw.Length -lt 8) { throw 'Use at least 8 characters for the guestshouse password.' }
if ($appPw -match "'") { throw 'Please choose a password without a quote mark in it.' }

$env:PGPASSWORD = $adminPw
try {
  & $psql -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -c @"
DO `$`$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'guestshouse') THEN
    CREATE ROLE guestshouse LOGIN CREATEDB PASSWORD '$appPw';
  ELSE
    ALTER ROLE guestshouse LOGIN CREATEDB NOSUPERUSER PASSWORD '$appPw';
  END IF;
END `$`$;
"@
  $exists = & $psql -h localhost -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'guestshouse'"
  if ($exists -ne '1') { & $psql -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE guestshouse OWNER guestshouse' }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host 'Done. In server\.env put:' -ForegroundColor Green
Write-Host '  DATABASE_URL=postgresql://guestshouse:<the password you chose>@localhost:5432/guestshouse'
Write-Host '  TEST_DATABASE_URL=postgresql://guestshouse:<the password you chose>@localhost:5432/postgres'
