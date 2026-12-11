# Run after tests/maintenance-analytics.sql on a disposable local DB.
param([int]$Port = 55483, [string]$Database = 'postgres')
$ErrorActionPreference = 'Stop'
$psql = 'C:/Program Files/PostgreSQL/17/bin/psql.exe'
$pgArgs = @('-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-v','ON_ERROR_STOP=1','-q')
$folder = Join-Path $env:TEMP ('faithlog-periods-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder | Out-Null
function Check-Exit { if ($LASTEXITCODE -ne 0) { throw 'SQL check failed' } }
& $psql @pgArgs -c "SELECT public.set_maintenance_mode('off');"
Check-Exit
$before = [int](& $psql @pgArgs -At -c "SELECT count(*) FROM public.maintenance_analytics_periods WHERE source='automatic'")
$sql = Join-Path $folder 'first.sql'
"BEGIN; SELECT public.set_maintenance_mode('locked'); SELECT pg_sleep(2); COMMIT;" | Set-Content -Encoding utf8 $sql
$first = Start-Process -FilePath $psql -WindowStyle Hidden -PassThru -ArgumentList (@('-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-v','ON_ERROR_STOP=1','-f',$sql)) -RedirectStandardOutput (Join-Path $folder 'first.out') -RedirectStandardError (Join-Path $folder 'first.err')
$deadline = [DateTime]::UtcNow.AddSeconds(10)
do {
  $held = [int](& $psql @pgArgs -At -c "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=782160431 AND mode='ExclusiveLock' AND granted")
  if ($held -gt 0) { break }
  Start-Sleep -Milliseconds 30
} while ([DateTime]::UtcNow -lt $deadline)
if ($held -eq 0) { throw 'First transition did not acquire lock' }
# A concurrent direct UPDATE must wait before locking the state row, avoiding a lock-order deadlock.
& $psql @pgArgs -c "SET statement_timeout='10s'; UPDATE public.maintenance_state SET mode='verify' WHERE id;"
Check-Exit
if (!$first.WaitForExit(10000) -or $first.ExitCode -ne 0) { throw 'First transition failed' }
$check = Join-Path $folder 'check.sql'
@"
DO 'BEGIN
  ASSERT (SELECT mode FROM public.maintenance_state WHERE id)=''verify'';
  ASSERT (SELECT count(*) FROM public.maintenance_analytics_periods WHERE source=''automatic'')=$before+1;
  ASSERT (SELECT count(*) FROM public.maintenance_analytics_periods WHERE ended_at IS NULL)=1;
END';
SELECT public.set_maintenance_mode('off');
DO 'BEGIN ASSERT NOT EXISTS(SELECT 1 FROM public.maintenance_analytics_periods WHERE ended_at IS NULL); END';
"@ | Set-Content -Encoding utf8 $check
& $psql @pgArgs -f $check
Check-Exit
Write-Output 'PASS concurrent RPC and direct UPDATE serialize into one closed maintenance period'
