import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const rulesContent = fs.readFileSync('firestore.rules', 'utf8');

test('Firestore rules include global default-deny and verified ownership gates', () => {
  assert.match(rulesContent, /rules_version = '2';/);
  assert.match(rulesContent, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /allow list: if false;/);
});

test('Firestore rules enforce Eight Pillars validation helpers and immutability across all collections', () => {
  for (const collection of ['preferences', 'projects', 'monitors', 'reports']) {
    assert.ok(
      rulesContent.includes(`match /${collection}/`),
      `Missing match block for ${collection}`
    );
  }
  assert.match(rulesContent, /isValidUserProfile\(incoming\(\), userId\)/);
  assert.match(rulesContent, /isValidUserPreferences\(incoming\(\), userId\)/);
  assert.match(rulesContent, /isValidResearchProject\(incoming\(\), userId, projectId\)/);
  assert.match(rulesContent, /isValidResearchMonitor\(incoming\(\), userId, monitorId\)/);
  assert.match(rulesContent, /isValidResearchReport\(incoming\(\), userId, reportId\)/);
  assert.match(rulesContent, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/);
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
});
