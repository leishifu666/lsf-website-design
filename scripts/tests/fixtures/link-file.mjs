import {symlink} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';

// Keep a real filesystem alias when Windows disallows file symlinks.
export async function linkFile(site, target, alias) {
  try {
    await symlink(target, join(site, alias), 'file');
    return alias;
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    const folder = alias + '-dir';
    await symlink(dirname(target), join(site, folder), 'junction');
    return folder + '/' + basename(target);
  }
}
