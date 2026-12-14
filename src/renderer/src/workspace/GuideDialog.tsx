import { useId, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { BookOpen, X } from 'lucide-react'
import { ChapterGuide } from './ChapterGuide'

const topics = [
  {
    name: '快速开始',
    title: '先做一章，听到第一段成品',
    content: <>
      <p>第一次使用时，可以从示例作品《潮汐邮局》开始。左边选章节，中间校对台词，右边为角色绑定音色，底部播放和查看任务进度。</p>
      <ol>
        <li><strong>准备一章。</strong> 示例已有说话人，可直接练习校对。没有示例时，打开「导入小说」，展开分章规则并点「填入分章示例」。</li>
        <li><strong>配好模型和音色。</strong> LLM 负责识别说话人、加语音标签；TTS 负责把文字念出来。只想给示例作品配音、且 TTS 未启用标签库时，不必先配置 LLM。</li>
        <li><strong>先试听一句。</strong> 给这句的角色绑好音色，点击台词旁的「配音」。确认声音合适后，再合成当前章、导出音频。</li>
      </ol>
      <p className="vn-guide-note">浏览教程、预览分章和手动校对不需要联网。标注、试听和配音会请求您配置的本地或第三方服务；第三方服务可能计费。</p>
    </>
  },
  {
    name: '模型与音色',
    title: '先登记服务，再绑定角色',
    content: <>
      <ol>
        <li><strong>设置语言模型。</strong> 打开「模型与音色设置 → 语言模型 LLM」，选择服务的接入方式，按供应商文档填写地址、模型 ID 和所需的 API Key。先点「测试连接」，成功后点「保存配置」。有多个 LLM 时，用「设为当前模型」选择标注时使用的那一个。</li>
        <li><strong>设置语音服务。</strong> 切到「语音合成 TTS」，按服务文档填写地址和模型等信息。测试时还要填测试用 Voice ID；GPT-SoVITS 则填写服务端可访问的参考音频路径。测试成功后保存配置。</li>
        <li><strong>登记音色。</strong> 在「音色管理」里先选所属的 TTS 配置，再新增音色，填写名称、Voice ID 和语速。可以先「试听」，满意后「保存音色」。这里的 Voice ID 由服务商提供，不是您给音色起的名字。</li>
        <li><strong>绑定角色。</strong> 回到工作台，在右侧「角色与音色」中依次选 TTS 配置和音色。只切换 TTS 下拉框是浏览候选，选中具体音色才会变更绑定；旁白也要绑定才能配音。</li>
      </ol>
    </>
  },
  {
    name: '导入与分章',
    title: '先看分章预览，再创建作品',
    content: <>
      <p>点击「导入小说」，选择 UTF-8 或 GB18030 编码的 TXT / MD，也可以直接粘贴正文。检查作品名称和「分章预览」里的标题、顺序与章数，再点「创建作品」。</p>
      <ChapterGuide />
      <p>若目录也被识别成章节，先在导入框里删掉目录行。如果章数不对，调整标题格式，等预览更新后再创建。导入框里的编辑不会改写源文件。</p>
    </>
  },
  {
    name: '切分与校对',
    title: '把每句分给正确的说话人',
    content: <>
      <p>导入时，程序已经按换行和成对引号切出朗读片段，较长的片段会再按标点等断开。「切分与标注」里的 LLM 处理的是这些片段，不会改写正文或重新分章。</p>
      <ol>
        <li><strong>先识别说话人。</strong> 点击「切分与标注」，选当前章节或整部作品。新导入时先用「仅识别说话人」；已有带标签库的音色时，可以先识别再加标签，也能单独补标签。</li>
        <li><strong>处理「待确认」。</strong> 首轮漏标或结果异常会自动复核一次。若仍没有足够线索，在句首的说话人下拉框手动选择，确认后会锁定，后续自动识别不会覆盖。</li>
        <li><strong>调整切分。</strong> 选中台词，把光标放到合适位置，再点「拆分」；也可以点「合并下句」。如果正文已改过导致无法拆分，先用「还原原文」再拆。</li>
        <li><strong>按需加语音标签。</strong> 在音色所属的 TTS 配置中填写标签库，每条单独一行，例如 <code>(laughs) 轻笑</code> 或 <code>[低声] 压低声音</code>。括号格式须符合服务商要求；MiniMax 停顿需在库里单独声明 <code>&lt;#x#&gt; 插入停顿</code>。选中某句可用「标注本句」重做。</li>
      </ol>
    </>
  },
  {
    name: '配音与导出',
    title: '先试听，再合成和导出',
    content: <>
      <ol>
        <li><strong>听一句。</strong> 点击台词旁的「配音」，生成后点播放。若改了角色音色、朗读文本或标签，应重新合成受影响的台词。</li>
        <li><strong>合成一章。</strong> 点击「批量配音」，先选当前章节。待确认的说话人和未绑定音色的角色需要先处理。已有有效音频会复用；若所绑定的 TTS 有标签库，缺少有效标签的台词会在配音前自动补标。</li>
        <li><strong>查看任务。</strong> 底部显示进度，可暂停、继续或停止。停止后已完成的片段会保留。部分句子失败时，先查看提示，再按需选择「仅重试失败片段」。</li>
        <li><strong>导出。</strong> 选定范围内的台词都生成音频后，点击「导出音频」，选择 MP3 或 WAV、句间停顿和保存位置。选择整部作品时还可按章节分别导出。</li>
      </ol>
    </>
  },
  {
    name: '常见问题',
    title: '遇到问题，先看台词上的提示',
    content: <dl className="vn-guide-faq">
      <dt>为什么只有一章，或者分出了多余的章节？</dt>
      <dd>检查标题是否单独一行、有没有 Markdown 的 <code>#</code> 前缀，或原文是否带章节目录。修改导入框里的文本，以分章预览为准。</dd>
      <dt>为什么角色下拉框找不到我的音色？</dt>
      <dd>确认音色已保存到同一条 TTS 配置。不同配置的音色不混用，即使它们来自同一服务商。</dd>
      <dt>复核后仍提示异常，该怎么办？</dt>
      <dd>说话人不明请手动选择。未声明标签请检查该角色对应的标签库，再用「标注本句」重试。若是鉴权或模型接口错误，先在设置中「测试连接」。</dd>
      <dt>怎样删除不需要的内容？</dt>
      <dd>用顶部作品名旁的删除按钮、章节旁的删除按钮，或选中句子的「删除台词」。每部作品至少一章、每章至少一句；想删掉最后一章，可删整部作品。删除不可撤销，但不会删除导入的源文件和已导出的音频。</dd>
    </dl>
  }
]

export function GuideDialog() {
  const [step, setStep] = useState(0)
  const topicId = useId()
  const topic = topics[step]
  const last = step === topics.length - 1

  return <Dialog.Root onOpenChange={open => { if (open) setStep(0) }}>
    <Dialog.Trigger asChild>
      <button type="button" className="vn-btn">
        <BookOpen size={16} aria-hidden="true" />新手教程
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="vn-dialog-overlay">
        <Dialog.Content className="vn-dialog vn-guide-dialog">
          <div className="vn-dialog-head">
            <div>
              <Dialog.Title>新手教程</Dialog.Title>
              <Dialog.Description>从一章小说到第一段有声书</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="vn-icon-btn" aria-label="关闭教程"><X size={18} /></button>
            </Dialog.Close>
          </div>
          <div className="vn-guide-body">
            <nav className="vn-guide-nav" aria-label="教程目录">
              {topics.map(({ name }, i) => <button key={name} type="button" aria-current={i === step ? 'step' : undefined}
                onClick={() => setStep(i)}>
                <span aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>{name}
              </button>)}
            </nav>
            <section key={step} className="vn-guide-page" tabIndex={0} aria-labelledby={topicId}>
              <h3 id={topicId}>{topic.title}</h3>
              {topic.content}
            </section>
          </div>
          <div className="vn-dialog-foot">
            <span className="vn-guide-progress" role="status">{step + 1} / {topics.length} · {topic.name}</span>
            <button type="button" className="vn-btn" disabled={step === 0} onClick={() => setStep(step - 1)}>上一步</button>
            {last ? <Dialog.Close asChild>
              <button type="button" className="vn-btn vn-btn-primary">完成</button>
            </Dialog.Close> : <button type="button" className="vn-btn vn-btn-primary" onClick={() => setStep(step + 1)}>下一步</button>}
          </div>
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>
}
