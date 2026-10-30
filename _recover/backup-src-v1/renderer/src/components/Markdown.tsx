import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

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
            return (
              <a
                href={href}
                onClick={(event) => {
                  event.preventDefault()
                  if (!href) return
                  void window.api.app.openExternal(href).then((opened) => {
                    // 主进程只放行 http/https，其余返回 false
                    if (opened === false) onLinkBlocked?.(href)
                  })
                }}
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

