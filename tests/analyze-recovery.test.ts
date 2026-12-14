import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyze, AnalyzeReviewError, applyLabels } from '../src/main/novel/analyze'
import { isChatConfigurationError } from '../src/main/providers'
import { newProvider } from '../src/shared/providers'
import type { Role, Segment } from '../src/shared/types'

const provider = { ...newProvider('llm'), url: 'https://test.invalid/v1', model: 'test-model' }
const roles: Role[] = [
  { id: 'narrator', name: '旁白', aliases: [], voiceId: '', color: 0 },
  { id: 'lin', name: '林澈', aliases: ['阿澈'], voiceId: '', color: 1 },
  { id: 'shen', name: '沈遥', aliases: [], voiceId: '', color: 2 }
]
const line = (id: string, text: string, roleId = '', locked = false): Segment => ({ id, text, source: text, roleId, locked })
const reply = (content: string) => Response.json({ choices: [{ message: { content } }] })
const labels = (items: object[]) => reply(JSON.stringify(items))

function mockFetch(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>()
  for (const response of responses) fetch.mockResolvedValueOnce(response)
  vi.stubGlobal('fetch', fetch)
  const prompt = (i: number) => JSON.parse(JSON.parse(String(fetch.mock.calls[i][1]?.body)).messages[1].content)
  return { fetch, prompt }
}

afterEach(() => vi.unstubAllGlobals())

describe('说话人二次复核', () => {
  it('保留正确判断，只复核缺失、重复、格式错误、身份不明或疑似混为旁白的行', async () => {
    const good = line('good', '“先到这里。”')
    const narrated = line('narrated', '潮水漫过石阶。')
    const missing = line('missing', '“慢一点。”')
    const duplicate = line('duplicate', '“等等。”')
    const invalid = line('invalid', '“我没事。”')
    const uncertain = line('uncertain', '“谁在那里？”')
    const quoted = line('quoted', '“马上就来。”')
    const outside = line('outside', '林澈叹了口气。')
    const locked = line('locked', '“过来。”沈遥招手。', 'shen', true)
    const chapter = [good, narrated, outside, missing, locked, duplicate, invalid, uncertain, quoted]
    const chunk = chapter.filter(l => l !== outside)
    const onReview = vi.fn(async () => {
      expect(fetch).toHaveBeenCalledTimes(1)
    })
    const { fetch, prompt } = mockFetch(
      labels([
        { id: 'good', speaker: ' 阿澈 ' }, { id: 'narrated', speaker: 'narrator' },
        { id: 'duplicate', speaker: '沈遥' }, { id: 'duplicate', speaker: '沈遥' },
        { id: 'invalid', speaker: 7 }, { id: 'uncertain', speaker: null }, { id: 'quoted', speaker: '旁白' },
        { id: 'locked', speaker: '旁白' }, { id: 'unrequested', speaker: '不存在的人' }
      ]),
      labels([
        { id: 'good', speaker: '别的人' }, { id: 'narrated', speaker: null }, { id: 'locked', speaker: '林澈' },
        { id: 'missing', speaker: '林澈' }, { id: 'duplicate', speaker: '沈遥' },
        { id: 'invalid' }, { id: 'uncertain', speaker: '未知说话人' }, { id: 'quoted', speaker: 'narrator' }
      ])
    )
    const result = await analyze(provider, 'k', roles, chunk, [], undefined, { chapterLines: chapter, onReview })
    expect(onReview).toHaveBeenCalledExactlyOnceWith(5)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(prompt(0).lines.map((l: Segment) => l.id)).not.toContain('locked')
    const review = prompt(1)
    expect(review.lines.map((l: Segment) => l.id)).toEqual(['missing', 'duplicate', 'invalid', 'uncertain', 'quoted'])
    expect(review.lines[0]).toMatchObject({ issue: expect.stringContaining('缺少'), before: ['good', 'narrated', 'outside'], after: ['locked', 'duplicate', 'invalid', 'uncertain'] })
    expect(review.lines[1].issue).toContain('重复')
    expect(review.lines[2].issue).toContain('字段无效')
    expect(review.lines[3].issue).toContain('未确定')
    expect(review.lines[4].issue).toContain('独立引文')
    expect(review.neighbors).toEqual(expect.arrayContaining([
      { id: 'good', text: good.text, speaker: '阿澈' },
      { id: 'locked', text: locked.text, speaker: '沈遥' },
      { id: 'outside', text: outside.text, speaker: null }
    ]))
    expect(result).toEqual([
      { id: 'good', speaker: '阿澈' }, { id: 'narrated', speaker: '旁白' },
      { id: 'missing', speaker: '林澈' }, { id: 'duplicate', speaker: '沈遥' },
      { id: 'invalid', speaker: null, error: expect.stringContaining('字段无效') },
      { id: 'uncertain', speaker: null }, { id: 'quoted', speaker: null }
    ])

    const bookRoles = [...roles]
    applyLabels(bookRoles, chunk, [...result, { id: 'locked', speaker: '旁白' }])
    expect(chapter.map(l => l.roleId)).toEqual(['lin', 'narrator', '', 'lin', 'shen', 'shen', '', '', ''])
    expect(bookRoles).toHaveLength(3)
  })

  it('仍接受合法旁白、别名、原文中的新角色实名，并可区分非台词引用', async () => {
    const { fetch } = mockFetch(
      reply('```json\n[{"id":"a","speaker":"旁白"},{"id":"b","speaker":"阿澈"},{"id":"c","speaker":"周医师"}]\n```'),
      labels([{ id: 'd', speaker: '旁白' }]),
      labels([{ id: 'd', speaker: '旁白', nonDialogue: true }])
    )
    const prior = [line('a', '他眯起眼。'), line('b', '“等等我。”'), line('c', '“我去看看。”')]
    expect(await analyze(provider, 'k', roles, prior, [])).toEqual([
      { id: 'a', speaker: '旁白' }, { id: 'b', speaker: '阿澈' }, { id: 'c', speaker: '周医师' }
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await analyze(provider, 'k', roles, [line('d', '“非请勿入”')], [line('sign', '木牌写着：')])).toEqual([
      { id: 'd', speaker: '旁白' }
    ])
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each(['非 JSON', '{"id":"a","speaker":"旁白"}', '[]', '[{"id":"other","speaker":"旁白"}]'])(
    '整批结构异常 %s 仅复核一次', async first => {
      const { fetch, prompt } = mockFetch(reply(first), labels([{ id: 'a', speaker: '旁白' }]))
      const onReview = vi.fn(async () => {})
      const result = await analyze(provider, 'k', roles, [line('a', '门开了。')], [], undefined, { onReview })
      expect(result).toEqual([{ id: 'a', speaker: '旁白' }])
      expect(onReview).toHaveBeenCalledExactlyOnceWith(1)
      expect(prompt(1).lines[0].issue).toMatch(/不是有效的 JSON 数组|未返回任何请求的片段/)
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  )

  it('最初的返回整批异常时，复核仍异常则直报，不能循环请求', async () => {
    const { fetch } = mockFetch(reply('[]'), reply('仍缺少数组'))
    await expect(analyze(provider, 'k', roles, [line('a', '门开了。')], [])).rejects.toThrow('不是有效的 JSON 数组')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('复核响应整体损坏时只给待复核句记录协议错误', async () => {
    const { fetch } = mockFetch(labels([{ id: 'a', speaker: '旁白' }]), reply('返回已损坏'))
    expect(await analyze(provider, 'k', roles, [line('a', '门开了。'), line('b', '“请进。”')], [])).toEqual([
      { id: 'a', speaker: '旁白' }, { id: 'b', speaker: null, error: expect.stringContaining('不是有效的 JSON 数组') }
    ])
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('故障恢复与逐项复核共用两次请求预算', async () => {
    const { fetch, prompt } = mockFetch(new Response(null, { status: 503 }), labels([{ id: 'a', speaker: null }]))
    expect(await analyze(provider, 'k', roles, [line('a', '“请进。”')], [])).toEqual([{ id: 'a', speaker: null }])
    expect(prompt(1).lines[0].issue).toContain('HTTP 503')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403, 404])('HTTP %i 不可重试，直接报告提供方错误', async status => {
    const { fetch } = mockFetch(new Response('不要回显请求细节', { status }))
    const onReview = vi.fn(async () => {})
    await expect(analyze(provider, 'k', roles, [line('a', '门开了。')], [], undefined, { onReview }))
      .rejects.toThrow(`HTTP ${status}`)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(onReview).not.toHaveBeenCalled()
  })

  it('本地配置无效直接报错，不发请求也不复核', async () => {
    const { fetch } = mockFetch()
    const onReview = vi.fn(async () => {})
    await expect(analyze({ ...provider, url: 'not a url' }, 'k', roles, [line('a', '门开了。')], [], undefined, { onReview }))
      .rejects.toThrow()
    expect(fetch).not.toHaveBeenCalled()
    expect(onReview).not.toHaveBeenCalled()
  })

  it('复核鉴权失败原样上报并携带已确认标签供队列保存', async () => {
    const { fetch } = mockFetch(labels([{ id: 'a', speaker: '旁白' }]), new Response(null, { status: 401 }))
    const result = analyze(provider, 'k', roles, [line('a', '门开了。'), line('b', '“请进。”')], [])
    await expect(result).rejects.toBeInstanceOf(AnalyzeReviewError)
    const error = await result.catch(e => e as AnalyzeReviewError)
    expect(error).toMatchObject({ message: expect.stringContaining('HTTP 401'), labels: [{ id: 'a', speaker: '旁白' }] })
    expect(error instanceof AnalyzeReviewError && isChatConfigurationError(error.cause)).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('复核前取消立即退出，不发出第二条请求', async () => {
    const { fetch } = mockFetch(reply('坏响应'))
    const controller = new AbortController()
    const onReview = vi.fn(async () => { controller.abort() })
    await expect(analyze(provider, 'k', roles, [line('a', '“快跑。”')], [], controller.signal, { onReview }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(onReview).toHaveBeenCalledExactlyOnceWith(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('请求中取消立即退出，不把取消误判为结构异常', async () => {
    const { fetch } = mockFetch()
    const controller = new AbortController()
    fetch.mockImplementationOnce((_, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      controller.abort()
    }))
    const onReview = vi.fn(async () => {})
    await expect(analyze(provider, 'k', roles, [line('a', '“快跑。”')], [], controller.signal, { onReview }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(onReview).not.toHaveBeenCalled()
  })

  it('不请求已锁定片段，预先取消也不发请求', async () => {
    const { fetch } = mockFetch()
    expect(await analyze(provider, 'k', roles, [line('locked', '门开了。', 'lin', true)], [])).toEqual([])
    await expect(analyze(provider, 'k', roles, [line('a', '门开了。')], [], AbortSignal.abort()))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
