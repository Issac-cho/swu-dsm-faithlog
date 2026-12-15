# Only the disposable fixture from community-closures-bootstrap.sql. Never a production connection.
param([int]$Port = 55485, [string]$Database = 'closure_final')
$ErrorActionPreference = 'Stop'
if ($Port -ne 55485 -or $Database -notlike 'closure_*') { throw 'Use the isolated closure fixture only' }
$psql = 'C:/Program Files/PostgreSQL/17/bin/psql.exe'
$pgArgs = @('-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-w','-v','ON_ERROR_STOP=1','-q')
& $psql @pgArgs -c "INSERT INTO auth.users(id) VALUES('90000000-0000-4000-8000-000000000001'); INSERT INTO public.profiles VALUES('90000000-0000-4000-8000-000000000001','synthetic race'); INSERT INTO public.communities(id,name) VALUES('90000000-0000-4000-8000-000000000002','Race'); INSERT INTO public.community_memberships(community_id,user_id,role) VALUES('90000000-0000-4000-8000-000000000002','90000000-0000-4000-8000-000000000001','admin'); INSERT INTO public.checklist_items(id,community_id,user_id,name) VALUES('90000000-0000-4000-8000-000000000003','90000000-0000-4000-8000-000000000002','90000000-0000-4000-8000-000000000001','initial');"
if ($LASTEXITCODE -ne 0) { throw 'Fixture seed failed' }
$folder = Join-Path $env:TEMP ('faithlog-closure-race-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder | Out-Null
$writerFile = Join-Path $folder 'writer.sql'
"BEGIN; UPDATE public.checklist_items SET name='committed before freeze' WHERE id='90000000-0000-4000-8000-000000000003'; SELECT pg_sleep(2); COMMIT;" | Set-Content -LiteralPath $writerFile -Encoding utf8
$writer = Start-Process -FilePath $psql -WindowStyle Hidden -PassThru -ArgumentList ($pgArgs + @('-f',$writerFile)) -RedirectStandardOutput (Join-Path $folder 'writer.out') -RedirectStandardError (Join-Path $folder 'writer.err')
$deadline = [DateTime]::UtcNow.AddSeconds(10)
do {
  $held = & $psql @pgArgs -At -c "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=782160432 AND mode='ShareLock' AND granted;"
  if ([int]$held -gt 0) { break }
  Start-Sleep -Milliseconds 30
} while ([DateTime]::UtcNow -lt $deadline)
if ([int]$held -eq 0) { throw 'Writer did not acquire closure fence' }
& $psql @pgArgs -c "SET statement_timeout='10s'; SELECT set_config('request.jwt.claim.sub','90000000-0000-4000-8000-000000000001',false); SELECT public.schedule_community_closure('90000000-0000-4000-8000-000000000002','Race',true,'90000000-0000-4000-8000-000000000004');"
if ($LASTEXITCODE -ne 0 -or !$writer.WaitForExit(10000) -or $writer.ExitCode -ne 0) { throw 'Schedule did not drain the active writer' }
$verifyFile = Join-Path $folder 'verify.sql'
@'
DO $$ BEGIN
 ASSERT (SELECT name='committed before freeze' FROM public.checklist_items WHERE id='90000000-0000-4000-8000-000000000003');
 BEGIN
  UPDATE public.checklist_items SET name='must fail' WHERE id='90000000-0000-4000-8000-000000000003';
  RAISE EXCEPTION 'post-freeze write succeeded';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM<>'공동체 폐쇄 절차가 진행 중이므로 변경할 수 없습니다.' THEN RAISE; END IF;
 END;
END $$;
'@ | Set-Content -LiteralPath $verifyFile -Encoding utf8
& $psql @pgArgs -f $verifyFile
if ($LASTEXITCODE -ne 0) { throw 'Post-freeze verification failed' }
Write-Output 'PASS active writer commits before schedule; subsequent writes fail'
