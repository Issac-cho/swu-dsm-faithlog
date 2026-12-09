# Isolated PostgreSQL fixture ONLY, after tests/engagement-alarms.sql. Never reads production credentials.
param([string]$Database = 'engagement_release', [int]$Port = 55439)
$ErrorActionPreference = 'Stop'
$pgCli = (Get-Command psql).Source
$pgArgs = @('-h', '127.0.0.1', '-p', "$Port", '-U', 'postgres', '-d', $Database, '-v', 'ON_ERROR_STOP=1')
$before = & $pgCli @pgArgs -At -c "SELECT count(*) FROM public.engagement_events WHERE kind='cell_leader';"
if ($LASTEXITCODE -ne 0) { throw 'Fixture unavailable' }
& $pgCli @pgArgs -q -c "BEGIN; UPDATE public.communities SET talent_start_date=talent_start_date; DELETE FROM public.talent_transactions; INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',30,'TEST'),('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',10,'TEST'); COMMIT;"
if ($LASTEXITCODE -ne 0) { throw 'Fixture reset failed' }
$testDir = Join-Path $env:TEMP ('faithlog-rank-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testDir | Out-Null
$firstSql = Join-Path $testDir 'first.sql'
$secondSql = Join-Path $testDir 'second.sql'
"BEGIN; INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',30,'TEST'); SELECT pg_sleep(0.8); COMMIT;" | Set-Content -Encoding utf8 $firstSql
"BEGIN; INSERT INTO public.talent_transactions(user_id,community_id,amount,reason) VALUES('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001',20,'TEST'); COMMIT;" | Set-Content -Encoding utf8 $secondSql
$baseArgs = "-h 127.0.0.1 -p $Port -U postgres -d $Database -v ON_ERROR_STOP=1 -q -f "
$first = Start-Process -FilePath $pgCli -WindowStyle Hidden -PassThru -ArgumentList ($baseArgs + '"' + $firstSql + '"') -RedirectStandardError (Join-Path $testDir 'first-error.txt') -RedirectStandardOutput (Join-Path $testDir 'first-output.txt')
Start-Sleep -Milliseconds 200
$second = Start-Process -FilePath $pgCli -WindowStyle Hidden -PassThru -ArgumentList ($baseArgs + '"' + $secondSql + '"') -RedirectStandardError (Join-Path $testDir 'second-error.txt') -RedirectStandardOutput (Join-Path $testDir 'second-output.txt')
if (!$first.WaitForExit(15000) -or !$second.WaitForExit(15000)) { throw "Concurrent transactions timed out; diagnostics: $testDir" }
if ($first.ExitCode -ne 0 -or $second.ExitCode -ne 0) { throw "Concurrent transaction failed; diagnostics: $testDir" }
$after = & $pgCli @pgArgs -At -c "SELECT count(*) FROM public.engagement_events WHERE kind='cell_leader';"
if ($LASTEXITCODE -ne 0 -or [int]$after -ne ([int]$before + 2)) { throw "Concurrent rank changes were lost or duplicated: before=$before after=$after" }
Write-Output 'PASS two concurrent committed transactions record both leadership changes'
