'use strict';

//Drift guards for .github/workflows/publish-prerelease.yml.
//A published npm version is permanent past the 72 hour unpublish window, and a
//prerelease that lands on the 'latest' dist-tag reaches every Homebridge UI
//install, so the invariants below are checked here rather than left to review.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');

const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'publish-prerelease.yml'), 'utf8');

//Split the jobs mapping into one block of text per job. Job keys are the only
//two-space-indented keys with no inline value, so the heading regex is enough
//without pulling in a YAML parser (this repo ships no runtime dependencies).
const jobs = (() => {
  const jobsIndex = workflow.indexOf('\njobs:');
  assert.notEqual(jobsIndex, -1, "publish-prerelease.yml has no 'jobs:' mapping");
  const section = workflow.slice(jobsIndex);
  const heading = /^ {2}([a-z][a-z0-9-]*):$/gm;
  const blocks = new Map();
  let previous = null;
  let match;
  while ((match = heading.exec(section)) !== null) {
    if (previous) blocks.set(previous.name, section.slice(previous.end, match.index));
    previous = { name: match[1], end: heading.lastIndex };
  }
  if (previous) blocks.set(previous.name, section.slice(previous.end));
  return blocks;
})();

describe('prerelease workflow', () => {
  it('requires id-token: write to authenticate to npm', () => {
    assert.ok(jobs.has('publish-prerelease'), 'no publish-prerelease job');
    assert.match(
      jobs.get('publish-prerelease'),
      /id-token: write/,
      'publish-prerelease cannot authenticate to npm without id-token: write'
    );
  });

  it('only runs on workflow_dispatch', () => {
    assert.match(workflow, /^on:\n {2}workflow_dispatch:$/m);
  });

  it('builds where no npm credential can be minted', () => {
    //npm ci and npm pack run package scripts, so they stay out of the job that
    //holds id-token. check-conventions (publish-build) checks the publish job.
    assert.ok(jobs.has('build'), 'no build job');
    assert.doesNotMatch(jobs.get('build'), /id-token/);
    assert.match(jobs.get('build'), /npm pack/);
    assert.match(jobs.get('publish-prerelease'), /needs: build/);
  });

  it('never publishes a prerelease to the latest dist-tag', () => {
    //The input guards run in the build job, before anything is packed, and the
    //publish job only runs once the build has passed them.
    const build = jobs.get('build');
    const prerelease = jobs.get('publish-prerelease');
    assert.match(prerelease, /npm publish \S+ --tag "\$DIST_TAG"/);
    assert.match(prerelease, /set -- \.\/dist\/\*\.tgz/, 'npm reads a bare dist/x.tgz as GitHub shorthand');
    assert.doesNotMatch(prerelease, /npm publish\s*$/m, 'an untagged npm publish would move the latest dist-tag');
    assert.match(build, /if \[ "\$DIST_TAG" = latest \]/, 'no guard against dispatching dist_tag: latest');
    assert.match(build, /\*-\*\) ;;/, 'no guard against dispatching a stable version');
  });

  it('keeps the prerelease version bump off the repository', () => {
    //release-please owns package.json's version and CHANGELOG.md. A committed
    //bump here would collide with its open release PR.
    assert.match(jobs.get('build'), /npm version "\$VERSION" --no-git-tag-version/);
  });

  it('passes dispatch inputs through the environment, not shell interpolation', () => {
    //Every job on the dispatch path, so a later one cannot reintroduce the hole.
    const inputs = {
      build: ['version', 'dist_tag'],
      'publish-prerelease': ['version', 'dist_tag'],
      'tag-prerelease': ['version'],
    };
    for (const [name, names] of Object.entries(inputs)) {
      const job = jobs.get(name);
      for (const input of names) {
        const env = input.toUpperCase();
        assert.match(
          job,
          new RegExp(`${env}: \\$\\{\\{ inputs\\.${input} \\}\\}`),
          `${name} does not read ${input} through env`
        );
      }
      //Those env lines are the only places an input may be expanded; anywhere
      //else means it reaches a run script, where a crafted value is shell.
      const expansions = job.match(/\$\{\{ *inputs\./g) ?? [];
      assert.equal(
        expansions.length,
        names.length,
        `${name} must only expand dispatch inputs into env, never into a run script`
      );
    }
  });

  it('tags the commit a published prerelease came from', () => {
    //The tag is what maps a beta a tester is running back to a commit on main.
    const tag = jobs.get('tag-prerelease');
    assert.ok(tag, 'no tag-prerelease job');
    assert.match(tag, /needs: publish-prerelease/, 'a tag must not outlive a failed publish');
    assert.match(tag, /refs\/tags\/prerelease\/\$VERSION/, 'the tag does not name the published version');
    assert.match(tag, /sha=\$GITHUB_SHA/, 'the tag does not point at the dispatched commit');
  });

  it('never turns a prerelease into a GitHub Release', () => {
    //release-please reads the Releases API to find the last release and applies
    //no prerelease filter, so a 1.2.0-beta.5 Release would outrank v1.1.0 and
    //become the version it bumps from. A plain ref is invisible to it: bare tags
    //are only its third-choice fallback, unreachable while a merged release PR or
    //a Release exists.
    const tag = jobs.get('tag-prerelease');
    assert.match(tag, /git\/refs/, 'the tag is not created through the plain git refs API');
    assert.doesNotMatch(
      tag,
      /gh release create|action-gh-release|\/releases/,
      'a GitHub Release would be read as the latest release'
    );
    //Belt-and-braces, and keeps `git tag -l 'v*'` meaning released versions.
    assert.doesNotMatch(tag, /refs\/tags\/v/, 'prerelease tags should not share the release tag namespace');
  });

  it('grants write access only to the job that creates the tag', () => {
    assert.match(jobs.get('tag-prerelease'), /contents: write/, 'the tag job cannot push a ref');
    assert.doesNotMatch(
      jobs.get('publish-prerelease'),
      /contents:/,
      'publish-prerelease should hold nothing but id-token while publishing'
    );
  });
});
