-- Keep historical snapshots, results and audit rows intact.
UPDATE settings SET data=json_set(data,'$.action','alert')
 WHERE key='config' AND json_extract(data,'$.action')='auto';
UPDATE settings SET data=json_remove(data,'$.isolation','$.skip_disabled','$.paused',
    '$.priority','$.bad_count','$.good_count','$.gap','$.allow_audio','$.allow_version',
    '$.allow_manual','$.max_percent','$.exclude','$.policy_model') WHERE key='config';
DELETE FROM settings WHERE key IN ('guard','bank_digest') OR key LIKE 'observe:%';
DELETE FROM outbox WHERE event!='confirmed_anomaly';

-- Never reinterpret a disabled-only plan as an enabled-account plan.
UPDATE plans SET data=json_set(data,'$.retired',json('true'),'$.enabled',json('false'),'$.next',0)
 WHERE json_extract(data,'$.scope') NOT IN ('','enabled','all');
UPDATE plans SET data=json_remove(data,'$.scope');
DELETE FROM schedules WHERE plan IN (SELECT id FROM plans WHERE json_extract(data,'$.retired'));

UPDATE accounts SET data=json_patch(data, (SELECT json_object(
    'last_result',json_extract(health.data,'$.last_result'),
    'screen_model',json_extract(health.data,'$.screen_model'),
    'streak',json_extract(health.data,'$.streak')) FROM health WHERE health.id=accounts.id))
 WHERE id IN (SELECT id FROM health);
PRAGMA user_version=3;
