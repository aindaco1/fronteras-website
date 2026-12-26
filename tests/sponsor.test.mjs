import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseHTML} from 'linkedom';

test('fallback has a required name and email, optional message and unchanged sponsor links', () => {
  const template=readFileSync('src/extrapages/sponsors.njk','utf8');
  const {document}=parseHTML(template);
  const form=document.querySelector('form[action="https://formspree.io/f/mzbqrpeo"]');
  assert.deepEqual([...form.querySelectorAll('input,textarea')].map(e=>[e.name||e.getAttribute('name'),e.hasAttribute('required')]),
    [['name',true],['email',true],['message',false]]);
  assert.match(template,/href="{{ sponsor.data.url }}"/);
  assert.match(template,/You or your company's full name/);
});
