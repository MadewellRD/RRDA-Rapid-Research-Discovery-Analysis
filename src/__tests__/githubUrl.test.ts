import { describe, it, expect } from 'vitest';
import { parseGitHubRepoUrl } from '../analyzers/githubUrl.js';

describe('parseGitHubRepoUrl', () => {
  it.each([
    ['https://github.com/octocat/hello-world', 'octocat', 'hello-world'],
    ['https://github.com/octocat/hello-world.git', 'octocat', 'hello-world'],
    ['https://www.github.com/octocat/hello-world/', 'octocat', 'hello-world'],
    ['http://github.com/octocat/hello-world', 'octocat', 'hello-world'],
    ['https://github.com/octocat/hello-world/tree/main/src', 'octocat', 'hello-world'],
    ['https://github.com/octocat/hello-world?tab=readme#top', 'octocat', 'hello-world'],
    ['https://GitHub.com/Octocat/Hello.World_2', 'Octocat', 'Hello.World_2'],
    ['git@github.com:octocat/hello-world.git', 'octocat', 'hello-world'],
  ])('accepts %s', (input, owner, repo) => {
    const ref = parseGitHubRepoUrl(input);
    expect(ref).not.toBeNull();
    expect(ref?.owner).toBe(owner);
    expect(ref?.repo).toBe(repo);
    expect(ref?.cloneUrl).toBe(`https://github.com/${owner}/${repo}.git`);
    expect(ref?.slug).toBe(`${owner}-${repo}`.toLowerCase());
  });

  it.each([
    ['not a url'],
    [''],
    ['octocat/hello-world'],
    ['https://example.com/octocat/hello-world'],
    ['https://github.com.evil.test/octocat/hello-world'],
    ['https://evil.test/?u=github.com/octocat/hello-world'],
    ['https://evil.test/github.com/octocat/hello-world'],
    ['https://user:pass@github.com/octocat/hello-world'],
    ['https://github.com:8443/octocat/hello-world'],
    ['https://github.com/octocat'],
    ['https://github.com/'],
    ['ftp://github.com/octocat/hello-world'],
    ['file:///etc/passwd'],
    ['ext::sh -c touch% /tmp/x'],
    ['https://github.com/-octocat/hello-world'],
    ['https://github.com/octocat/-hello'],
    ['https://github.com/octocat/hello world'],
    ['https://github.com/octocat/hello$(id)'],
    ['https://github.com/octocat/hello`id`'],
    ['https://github.com/octocat/hello";id;"'],
    ['https://github.com/octocat/..'],
    ['https://github.com/octocat/a..b'],
    ['https://github.com/oct--ocat/hello'],
    ['https://github.com/octocat-/hello'],
    ['git@github.com:octocat/hello;id'],
    ['https://github.com/octocat/hello\nid'],
  ])('rejects %j', (input) => {
    expect(parseGitHubRepoUrl(input)).toBeNull();
  });

  it('rejects non-strings and oversized input', () => {
    expect(parseGitHubRepoUrl(undefined)).toBeNull();
    expect(parseGitHubRepoUrl(null)).toBeNull();
    expect(parseGitHubRepoUrl(42)).toBeNull();
    expect(parseGitHubRepoUrl(`https://github.com/octocat/${'a'.repeat(3000)}`)).toBeNull();
  });
});
