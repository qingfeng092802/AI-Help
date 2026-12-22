import fs from 'fs'
import path from 'path'

/**
 * 同步原子写文件：先写带 PID/时间戳的临时文件再 rename，
 * Windows 杀软/索引器瞬时占用目标文件（EPERM/EBUSY）时回退 copyFileSync，
 * 任意失败都会清理临时文件避免磁盘残留。
 */
export function writeFileAtomicSync(targetPath: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  try {
    if (typeof content === 'string') {
      fs.writeFileSync(tmp, content, 'utf-8')
    } else {
      fs.writeFileSync(tmp, content)
    }
    try {
      fs.renameSync(tmp, targetPath)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'EPERM' || code === 'EBUSY') {
        fs.copyFileSync(tmp, targetPath)
        try {
          fs.unlinkSync(tmp)
        } catch {
          /* ignore */
        }
        return
      }
      throw error
    }
  } catch (error) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    } catch {
      /* ignore */
    }
    throw error
  }
}

/** 异步原子写文件：不阻塞主进程事件循环，Windows EPERM/EBUSY 短暂退避重试 */
export async function writeFileAtomicAsync(
  targetPath: string,
  content: string | Buffer
): Promise<void> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true })
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  try {
    if (typeof content === 'string') {
      await fs.promises.writeFile(tmp, content, 'utf-8')
    } else {
      await fs.promises.writeFile(tmp, content)
    }
    const delays = [15, 40, 100]
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        await fs.promises.rename(tmp, targetPath)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if ((code === 'EPERM' || code === 'EBUSY') && attempt < delays.length) {
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
          continue
        }
        throw error
      }
    }
  } catch (error) {
    try {
      await fs.promises.rm(tmp, { force: true })
    } catch {
      /* ignore */
    }
    throw error
  }
}
