export const chapterSample = `第一章 雾港来信
海雾漫过旧码头。林澈拾起一封信，说：“这封信是明天寄出的。”

第二章 最后一班渡轮
渡轮的汽笛响了。沈遥问：“我们还赶得上吗？”`

export function ChapterGuide() {
  return <div className="vn-chapter-guide">
    <p>程序在本机逐行识别标题，不调用模型。把章节标题单独放一行，不超过 100 字符，正文从下一行开始。</p>
    <ul>
      <li>中文编号：<code>第一章 雾港来信</code>、<code>第12回</code>、<code>正文 第２卷</code>。</li>
      <li>独立栏目：<code>序章</code>、<code>楔子</code>、<code>尾声</code>、<code>番外：雨夜</code>等。</li>
      <li>英文编号：<code>Chapter 1</code>、<code>Part IV</code>。</li>
    </ul>
    <p>空行和 <code>---</code> 不分章。即使导入的是 Markdown 文件，也要把 <code># 第一章</code> 改成 <code>第一章</code>。找不到标题时，全文归入「正文」；第一处标题前的文字另归为「前言」。</p>
    <pre aria-label="可导入的两章示例">{chapterSample}</pre>
  </div>
}
