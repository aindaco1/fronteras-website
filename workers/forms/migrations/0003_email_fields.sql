-- Only the published sponsor form with the original recipient is eligible.
UPDATE sponsor_form SET revision=revision+1, live=revision+1, mutation='0003-email-fields',
  draft=json_set(draft,'$.include',json_array('name','email','message'))
WHERE id=1 AND paused=0 AND revision=live
  AND draft=(SELECT definition FROM sponsor_versions WHERE version=sponsor_form.live)
  AND json_extract(draft,'$.recipients')=json_array('alonso@dustwave.xyz')
  AND json_extract(draft,'$.include')='[]'
  AND NOT EXISTS (SELECT 1 FROM sponsor_audit WHERE actor='migration' AND action='publish-email-fields');

INSERT INTO sponsor_versions(version,definition,created)
SELECT live,draft,unixepoch()*1000 FROM sponsor_form WHERE mutation='0003-email-fields'
ON CONFLICT(version) DO NOTHING;

INSERT INTO sponsor_audit(revision,actor,action,created)
SELECT revision,'migration','publish-email-fields',unixepoch()*1000
FROM sponsor_form WHERE mutation='0003-email-fields'
ON CONFLICT(revision) DO NOTHING;
