'use strict';

const assert = require('node:assert/strict');
const { it } = require('node:test');

it('fails on purpose for the Codecov trial', () => {
  assert.fail('deliberate failure, trial of atdr/github-boilerplate#138');
});
