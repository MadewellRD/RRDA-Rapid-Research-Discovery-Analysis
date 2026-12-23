import logger from '../logger.js';
import { getSetting } from '../config/settings.js';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { parseGitHubRepoUrl } from './githubUrl.js';

// execFile, never exec: git is spawned directly with an argument array, so no
// shell ever parses a URL that came from a scanner.
const execFileAsync = promisify(execFile);

export interface CloneResult {
  success: boolean;
  localPath: string;
  sizeMB: number;
  error?: string;
}

export class RepoCloner {
  private clonesDir: string;
  private maxSizeMB: number;
  private retentionHours: number;

  constructor() {
    this.clonesDir = process.env.CLONES_DIRECTORY || './clones';
    this.maxSizeMB = parseInt(getSetting('MAX_CLONE_SIZE_MB') || '500');
    this.retentionHours = parseInt(getSetting('CLONE_RETENTION_HOURS') || '1');

    // Ensure clones directory exists
    if (!fs.existsSync(this.clonesDir)) {
      fs.mkdirSync(this.clonesDir, { recursive: true });
    }
  }

  /**
   * Clone a repository with depth=1 (shallow clone)
   */
  async clone(repoUrl: string): Promise<CloneResult> {
    // The URL is validated and rebuilt before anything else touches it. Anything
    // that is not a plain GitHub repository URL is refused without spawning a process.
    const ref = parseGitHubRepoUrl(repoUrl);
    if (!ref) {
      logger.warn('  Refusing to clone: not a plain GitHub repository URL');
      return { success: false, localPath: '', sizeMB: 0, error: 'Unsupported repository URL (only https://github.com/<owner>/<repo> is cloned)' };
    }
    const slug = ref.slug;
    const localPath = path.join(this.clonesDir, slug);
    const resolvedClones = path.resolve(this.clonesDir);
    if (path.dirname(path.resolve(localPath)) !== resolvedClones) {
      return { success: false, localPath: '', sizeMB: 0, error: 'Clone path escapes the clones directory' };
    }

    // Skip if already cloned recently
    if (fs.existsSync(localPath)) {
      const stats = fs.statSync(localPath);
      const ageHours = (Date.now() - stats.mtimeMs) / (1000 * 60 * 60);
      if (ageHours < this.retentionHours) {
        const sizeMB = this.getDirSizeMB(localPath);
        logger.info(`  ♻️  Using existing clone: ${slug} (${sizeMB.toFixed(1)}MB, ${ageHours.toFixed(1)}h old)`);
        return { success: true, localPath, sizeMB };
      }
      // Stale clone — remove and re-clone
      this.cleanup(localPath);
    }

    try {
      logger.info(`  📥 Cloning ${ref.cloneUrl} (shallow)...`);

      // Shallow clone, async so it does not block the event loop. Argument
      // array, no shell; '--' ends option parsing before the URL and path.
      await execFileAsync(
        'git',
        ['clone', '--depth', '1', '--single-branch', '--', ref.cloneUrl, localPath],
        {
          timeout: 120000, // 2 min timeout
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
        }
      );

      const sizeMB = this.getDirSizeMB(localPath);

      // Check size limit
      if (sizeMB > this.maxSizeMB) {
        logger.info(`  ⚠️  Repo too large (${sizeMB.toFixed(1)}MB > ${this.maxSizeMB}MB), removing...`);
        this.cleanup(localPath);
        return { success: false, localPath: '', sizeMB, error: `Exceeds size limit: ${sizeMB.toFixed(1)}MB` };
      }

      logger.info(`  ✅ Cloned: ${slug} (${sizeMB.toFixed(1)}MB)`);
      return { success: true, localPath, sizeMB };

    } catch (error: any) {
      logger.info(`  ❌ Clone failed: ${error.message?.substring(0, 100)}`);
      this.cleanup(localPath);
      return { success: false, localPath: '', sizeMB: 0, error: error.message };
    }
  }

  /**
   * Clean up a cloned repository
   */
  cleanup(localPath: string): void {
    try {
      if (fs.existsSync(localPath)) {
        fs.rmSync(localPath, { recursive: true, force: true });
        logger.info(`  🗑️  Cleaned up: ${path.basename(localPath)}`);
      }
    } catch (e) {
      logger.warn(`  ⚠️  Cleanup failed for ${localPath}`);
    }
  }

  /**
   * Clean up all stale clones
   */
  cleanupStale(): void {
    if (!fs.existsSync(this.clonesDir)) return;

    const entries = fs.readdirSync(this.clonesDir);
    let cleaned = 0;

    for (const entry of entries) {
      const fullPath = path.join(this.clonesDir, entry);
      const stats = fs.statSync(fullPath);
      const ageHours = (Date.now() - stats.mtimeMs) / (1000 * 60 * 60);

      if (ageHours > this.retentionHours) {
        this.cleanup(fullPath);
        cleaned++;
      }
    }

    if (cleaned > 0) {
      logger.info(`  🧹 Cleaned up ${cleaned} stale clone(s)`);
    }
  }

  /**
   * Cross-platform directory size (MB), computed by recursively summing
   * file sizes via fs.stat rather than shelling out to `du` (which is not
   * available on Windows runners/dev boxes).
   */
  private getDirSizeMB(dirPath: string): number {
    try {
      return this.getDirSizeBytes(dirPath) / (1024 * 1024);
    } catch {
      return 0;
    }
  }

  private getDirSizeBytes(dirPath: string): number {
    let total = 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return 0;
    }

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        total += this.getDirSizeBytes(fullPath);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(fullPath).size;
        } catch {
          // File may have been removed mid-walk; skip it.
        }
      }
    }
    return total;
  }
}
