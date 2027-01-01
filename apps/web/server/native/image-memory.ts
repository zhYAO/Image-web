import { readFileSync } from 'node:fs';

const MiB = 1024 * 1024;

// RSS includes shared libraries and misses child processes. On the managed
// hosts read the same cgroup counter used to enforce the unit's MemoryMax.
function memoryInUseMiB() {
  const unit = /^0::\/system\.slice\/(zimage-native(?:-qa)?(?:-worker)?\.service)$/m.exec(
    readFileSync('/proc/self/cgroup', 'ascii'),
  )?.[1];
  if (!unit) return process.memoryUsage.rss() / MiB;
  const bytes = readFileSync(`/sys/fs/cgroup/system.slice/${unit}/memory.current`, 'ascii').trim();
  return /^\d+$/.test(bytes) && Number(bytes) > 0 ? Number(bytes) / MiB : NaN;
}

export function imageMemory() {
  const available =
    Number(/^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync('/proc/meminfo', 'ascii'))?.[1]) / 1024;
  return { used: memoryInUseMiB(), available };
}
