import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { MouseEvent } from 'react'

/**
 * AI 回答里的 Markdown / 代码块渲染。
 *
 * @param onLinkBlocked 链接被安全策略拒绝时的回调（主进程只放行 http/https）。
 *                      两个窗口各有自己的 toast 机制，所以由调用方决定怎么提示。
 */
export default function Markdown({
  children,
  onLinkBlocked
}: {
  children: string
  onLinkBlocked?: (url: string) => void
}): JSX.Element {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // 代码块加一个复制按钮
          pre({ children: preChildren }) {
            return <pre>{preChildren}</pre>
          },
          a({ href, children: linkChildren }) {
            /**
             * 左键走 onClick；**中键走的是 `auxclick`，不触发 onClick**。
             *
             * 以前只拦了左键，于是中键点链接会走 `<a>` 的默认行为 ——
             * 在悬浮窗（当时没设 setWindowOpenHandler）上会真的弹出新窗口去加载远程页。
             * 现在主进程三层都收口了（三窗口 deny + will-navigate），这里补上最后一道，
             * 让「中键」和「左键」行为一致：一律交给主进程的白名单 openExternal。
             */
            const open = (event: MouseEvent): void => {
              event.preventDefault()
              if (!href) return
              void window.api.app.openExternal(href).then((opened) => {
                // 主进程只放行 http/https，其余返回 false
                if (opened === false) onLinkBlocked?.(href)
              })
            }
            return (
              <a
                href={href}
                onClick={open}
                onAuxClick={open}
                onDragStart={(event) => event.preventDefault()}
              >
                {linkChildren}
              </a>
            )
          }
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
}

