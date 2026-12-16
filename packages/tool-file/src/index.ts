import { finder } from './find';
import { read } from './read';
import { writes } from './write';
import { sharedWrites, type FileAccess } from './paths';
export { WriteCoordinator, sharedWrites, canonical, target, digest, type FileAccess } from './paths';

export function createFileTools(access: FileAccess, locks = sharedWrites) {
  return [read(access), finder(access, 'glob'), finder(access, 'grep'), ...writes(access, locks)];
}
