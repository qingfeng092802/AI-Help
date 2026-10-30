/**
 * 豆包（火山引擎）语音握手失败的可操作提示。
 *
 * 单独拆成模块，是因为这段判读逻辑必须能被离线单测覆盖 ——
 * 里面的每一条分支都对应一次**真实网络探测**的返回，不是凭经验猜的。
 *
 * ## 实测结论（2026-10-16，对 openspeech.bytedance.com 的真实请求）
 *
 * | 场景 | HTTP | 响应体原文 |
 * | --- | --- | --- |
 * | 资源未开通（AppID/Token 对错都一样） | 401 | `load grant: requested grant not found in SaaS storage` |
 * | 把 Access Token 当 X-Api-Key 用 | 401 | `Invalid X-Api-Key` |
 * | AUC 端点传 `.duration` 后缀资源 ID | 400 | `resourceId volc.xxx.auc.duration is not allowed` |
 *
 * **最关键的一条**：网关先查资源开通状态，再校验凭证。
 * 实测把 AppID 和 Token 同时改成错的，返回的仍是同一句 grant not found。
 * 所以看到这句话时不该去核对凭证，而该去控制台开通服务 —— 这正是本项目
 * 之前绕了很大一圈才发现的问题（一直是 401，很容易误判成凭证错误）。
 */

/** 把资源 ID 翻译成「版本 + 套餐」的人话 */
export function describeResourceId(resourceId: string): { version: string; plan: string; label: string } {
  const id = resourceId ?? ''
  // 命名规则：bigasr = 大模型流式语音识别 1.0，seedasr = 豆包流式语音识别 2.0
  const version = id.startsWith('volc.seedasr') ? '2.0' : id.startsWith('volc.bigasr') ? '1.0' : '未知版本'
  const plan = id.endsWith('.concurrent') ? '并发版' : '小时版'
  return { version, plan, label: `「${version} ${plan}」（${id}）` }
}

/**
 * 生成握手失败提示。
 *
 * @param resourceId 当前配置的资源 ID
 * @param detail     失败详情，形如 `HTTP 401，logid 2026… · load grant: requested grant not found in SaaS storage`
 * @param authMode   当前用的鉴权方式，用于给出针对性建议
 */
export function describeHandshakeFailure(
  resourceId: string,
  detail: string,
  authMode: 'api-key' | 'legacy' | 'none' = 'none'
): string {
  const { version, plan, label } = describeResourceId(resourceId)
  const current = `当前资源 ID 是${label}`

  // —— 最优先：服务端明确说没开通。这条和「凭证填错」是两回事 ——
  if (/load grant|grant not found/i.test(detail)) {
    // 实测过的真实案例：控制台明明显示「已开通」，用旧版 App ID + Access Token
    // 仍然拿不到授权 —— 因为新控制台开通的服务，授权只认 API Key。
    const usingLegacy = authMode === 'legacy'
    const head = usingLegacy
      ? `**最可能的原因：你在用旧版的 App ID + Access Token。** ` +
        `从新控制台「快捷 API 接入」开通的服务，授权只认 API Key（X-Api-Key）；` +
        `实测控制台已显示「已开通」，用 App ID + Access Token 打过去仍然返回这句话。` +
        `请到「快捷 API 接入 → 获取 API Key」复制 API Key，填到设置里的「API Key」一栏（比 App ID 优先），再测一次。`
      : `**这不是 API Key 填错了** —— 实测把 API Key 故意改错，服务端返回的是另一句（Invalid X-Api-Key），` +
        `说明 Key 本身是被接受的。`
    return (
      `豆包语音握手被拒绝（${detail}）。` +
      `网关先查服务开通状态、后校验凭证，所以这句话的含义是**授权没找到**，${current}。\n` +
      head +
      `\n若填了 API Key 仍是这样，请依次确认：` +
      `① 控制台「快捷 API 接入」里开通的确实是「豆包流式语音识别 ${version} 标准版」，` +
      `且下拉选的就是它——注意别选成「录音文件识别」，那是另一个不通的服务` +
      `（走 HTTP 提交/轮询、且需要公网可访问的音频 URL，与本项目的 WebSocket 流式接口不通用）；` +
      `② 资源 ID 与开通的版本/套餐对应（小时版 vs 并发版）；` +
      `③ 刚开通的话等几分钟生效。`
    )
  }

  if (/Invalid X-Api-Key/i.test(detail)) {
    return (
      `豆包语音握手被拒绝（${detail}）。API Key 本身没被服务端接受。请确认：` +
      `① 是从「快捷 API 接入 → 获取 API Key」页面复制的完整字符串，没有多空格或截断；` +
      `② 没有把 Access Token 当成 API Key 填（两者是不同的东西，实测互换会得到这句）；` +
      `③ Key 未被禁用或重新生成过。`
    )
  }

  if (/is not allowed/i.test(detail)) {
    return (
      `豆包语音握手被拒绝（${detail}）。` +
      `资源 ID 的写法不被这个端点接受。本项目连的是流式端点 \`.../api/v3/sauc/bigmodel_async\`，` +
      `它只接受 \`volc.seedasr.sauc.*\` 或 \`volc.bigasr.sauc.*\` 这类**流式**资源 ID；` +
      `把 \`volc.*.auc.*\`（录音文件）这类资源 ID 填进来就会得到这句话。` +
      `请回控制台把「豆包流式语音识别」实例的资源 ID 完整复制过来。`
    )
  }

  const status = /HTTP (\d{3})/.exec(detail)?.[1]

  if (status === '401' || status === '403') {
    const first = authMode === 'api-key'
      ? `① API Key 是从「快捷 API 接入 → 获取API Key」复制的完整字符串，没有混填成 Access Token；`
      : `① App ID 与 Access Token 来自同一个应用，且没有混填成 API Key；`
    return (
      `豆包语音握手被拒绝（${detail}）。这是鉴权没通过，${current}。请依次确认：` +
      first +
      `② 该应用已在火山控制台开通「${version} ${plan}」这个组合；` +
      `③ 开通的版本（1.0 / 2.0）与套餐（小时版 / 并发版）必须与上面的资源 ID 完全对应，` +
      `只开通了 1.0 却把资源 ID 填成 2.0 同样会被拒绝。` +
      `（提示：新控制台「快捷API接入」签发的 API Key 只需填一个值即可，` +
      `旧版 App ID + Access Token 那套用于从「应用管理」拿的凭证。）`
    )
  }
  if (status === '404') {
    return `豆包语音握手失败（${detail}）。资源 ID 与端点不匹配，${current}，请回控制台核对资源 ID 是否复制完整。`
  }
  if (status === '400') {
    return `豆包语音握手失败（${detail}）。请求头或参数不合法，${current}，请检查 App ID 与 Access Token 是否带了多余空格。`
  }
  return (
    `豆包语音握手失败（${detail}）。${current}，` +
    `请确认该 App ID 已在控制台开通同一版本 + 同一套餐，且 Access Token 属于同一个应用。`
  )
}

