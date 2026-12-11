# Run only after tests/maintenance.sql on an isolated local database.
param([int]$Port = 55481, [string]$Database = 'postgres')
$ErrorActionPreference = 'Stop'
$psql = 'C:/Program Files/PostgreSQL/17/bin/psql.exe'
$pgArgs = @('-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-v','ON_ERROR_STOP=1','-q')
& $psql @pgArgs -c "SELECT public.set_maintenance_mode('off');"
if ($LASTEXITCODE -ne 0) { throw 'Fixture setup failed' }
$folder = Join-Path $env:TEMP ('faithlog-maintenance-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder | Out-Null
$sql = Join-Path $folder 'writer.sql'
"BEGIN; INSERT INTO public.fixture VALUES(55); SELECT pg_sleep(2); COMMIT;" | Set-Content -Encoding utf8 $sql
$writer = Start-Process -FilePath $psql -WindowStyle Hidden -PassThru -ArgumentList (@('-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-v','ON_ERROR_STOP=1','-f', $sql)) -RedirectStandardOutput (Join-Path $folder 'writer.out') -RedirectStandardError (Join-Path $folder 'writer.err')
# Wait for the writer to actually hold the shared lock, rather than relying on process startup timing.
$deadline = [DateTime]::UtcNow.AddSeconds(8)
do {
  $held = & $psql @pgArgs -At -c "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=782160431 AND mode='ShareLock' AND granted;"
  if ([int]$held -gt 0) { break }
  Start-Sleep -Milliseconds 30
} while ([DateTime]::UtcNow -lt $deadline)
if ([int]$held -eq 0) { throw 'Writer did not acquire the guard lock' }
& $psql @pgArgs -c "SET statement_timeout='10s'; SELECT public.set_maintenance_mode('locked');"
if ($LASTEXITCODE -ne 0 -or !$writer.WaitForExit(10000) -or $writer.ExitCode -ne 0) { throw 'Mode transition did not drain the writer' }
$check = Join-Path $folder 'check.sql'
"DO 'BEGIN ASSERT (SELECT mode FROM public.maintenance_state WHERE id)=''locked''; ASSERT EXISTS(SELECT 1 FROM public.fixture WHERE id=55); BEGIN INSERT INTO public.fixture VALUES(56); RAISE EXCEPTION ''Write escaped freeze''; EXCEPTION WHEN SQLSTATE ''P0001'' THEN IF SQLERRM <> ''서비스 점검 중입니다. 잠시 후 다시 이용해주세요.'' THEN RAISE; END IF; END; END';" | Set-Content -Encoding utf8 $check
& $psql @pgArgs -f $check
if ($LASTEXITCODE -ne 0) { throw 'Post-transition write was not rejected' }
Write-Output 'PASS mode transition waits for the active writer, then rejects subsequent writes'
