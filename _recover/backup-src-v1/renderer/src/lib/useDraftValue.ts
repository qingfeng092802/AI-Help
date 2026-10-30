import { useCallback, useEffect, useRef, useState } from 'react'

interface Pending<T> {
  value: T
  /** 调度当时捕获的提交函数 —— 绑定到「当时那个实体」，避免写错对象 */
  commit: (value: T) => void
}

/**
 * 受控输入的「本地草稿 + 防抖落库」。
 *
 * 为什么需要它：这些输入框原先的 value 直接绑定远端（设置 / 知识库）值，
 * 每次 onChange 都要 `await` 一次 IPC 写库、再 `await` 一次全量回读，
 * 最后用回读结果重渲染。异步回包顺序与按键顺序并不一致，回读的旧值会
 * 覆盖用户刚敲进去的字符 —— 表现为**快速输入丢字、光标跳回中间**。
 *
 * 行为约定：
 *  - 输入时**立即**更新本地 state（画面永远跟手），随后防抖提交；
 *  - 提交用**调度当时捕获的 commit**，所以中途切换条目 / 服务商也不会把内容写到别人身上；
 *  - 只有「没有待提交编辑」时，远端值变化才会同步到本地，避免打断正在输入的内容；
 *  - 切换 `key`（换条目 / 换服务商）或组件卸载时，会先把待提交内容立即落库，不丢字。
 *
 * @param key    实体标识（如 `entry-content:<id>`）。变化即视为「换了一个编辑对象」。
 * @param remote 远端权威值
 * @param commit 落库函数
 * @param delay  防抖时长（毫秒），默认 400
 */
export function useDraftValue<T>(
  key: string,
  remote: T,
  commit: (value: T) => void,
  delay = 400
): { value: T; setValue: (value: T) => void; flush: () => void } {
  const [value, setLocal] = useState<T>(remote)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingRef = useRef<Pending<T> | null>(null)
  const commitRef = useRef(commit)
  commitRef.current = commit
  const keyRef = useRef(key)

  const clearTimer = (): void => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  /** 立即把待提交内容落库（用调度时捕获的 commit） */
  const flush = useCallback((): void => {
    clearTimer()
    const pending = pendingRef.current
    pendingRef.current = null
    if (pending) pending.commit(pending.value)
  }, [])

  const setValue = useCallback(
    (next: T): void => {
      setLocal(next)
      pendingRef.current = { value: next, commit: commitRef.current }
      clearTimer()
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        const pending = pendingRef.current
        pendingRef.current = null
        if (pending) pending.commit(pending.value)
      }, delay)
    },
    [delay]
  )

  useEffect(() => {
    // 换了编辑对象：先把上一个对象未提交的内容落库，再接受新对象的远端值
    if (keyRef.current !== key) {
      flush()
      keyRef.current = key
      setLocal(remote)
      return
    }
    // 同一对象：远端值变化时同步，但不要打断正在输入的内容
    if (pendingRef.current === null) setLocal(remote)
  }, [key, remote, flush])

  // 卸载时把未提交内容落库，避免「改完就切走」导致丢失
  useEffect(() => () => flush(), [flush])

  return { value, setValue, flush }
}

