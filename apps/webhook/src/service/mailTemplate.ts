export interface MergeableMailInput {
  mrTitle: string
  mrIid: number | string
  projectPath: string
  sourceBranch: string
  targetBranch: string
  authorName: string
  authorUsername: string
  mrUrl: string
  tbIds: string[]
}

/**
 * 渲染「MR 可合并通知」邮件主题与 HTML 正文。
 * @param input MR 必要字段
 * @returns { subject, html }
 */
export const renderMergeableMail = (
  input: MergeableMailInput,
): { subject: string; html: string } => {
  const subject = `MR待合并，急急急!!!`

  const taskRow =
    input.tbIds.length > 0
      ? `<tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">任务</td>
      <td style="padding:6px 0;">${input.tbIds
        .map(
          (id) =>
            `<a href="https://www.teambition.com/task/${id}" style="color:#0969da;text-decoration:none;">${id}</a>`,
        )
        .join('、')}</td>
    </tr>`
      : ''

  const html = `
<div style="font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2329;max-width:680px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 8px;font-size:18px;font-weight:600;"><a href="${input.mrUrl}" style="color:#1f2329;text-decoration:none;">!${input.mrIid}</a>: ${input.mrTitle}</h2>
  <div style="display:inline-block;padding:2px 10px;border-radius:4px;background:#e7f6ed;color:#1a7f37;font-size:12px;font-weight:500;margin-bottom:16px;">✓ 可合并</div>

  <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
    <tr>
      <td style="padding:6px 0;color:#6b7280;width:90px;vertical-align:top;">项目</td>
      <td style="padding:6px 0;">${input.projectPath}</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">分支</td>
      <td style="padding:6px 0;"><code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${input.sourceBranch}</code> → <code style="background:#f3f4f6;padding:1px 6px;border-radius:3px;font-size:13px;">${input.targetBranch}</code></td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">作者</td>
      <td style="padding:6px 0;">${input.authorName}（@${input.authorUsername}）</td>
    </tr>
    <tr>
      <td style="padding:6px 0;color:#6b7280;vertical-align:top;">状态</td>
      <td style="padding:6px 0;">所有冲突已解决、检查通过，可以合并</td>
    </tr>
    ${taskRow}
  </table>

  <a href="${input.mrUrl}" style="display:inline-block;padding:10px 24px;background:#1f75cb;color:#fff;text-decoration:none;border-radius:6px;font-size:14px;font-weight:500;">前往合并 →</a>

  <p style="margin:24px 0 0;color:#9ca3af;font-size:12px;line-height:1.6;">此邮件由 GitLab webhook 在 MR 进入可合并状态时自动发送。如已处理请忽略。</p>
</div>
`.trim()

  return { subject, html }
}
