import { tr } from './i18n.ts'
import { z } from 'zod'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { createProject, projectCommand, projectDefaults } from './projects.ts'

export const draftSchema = z.strictObject({
  name: z.string().max(100).default(''),
  description: z.string().max(20000).default(''),
  slug: z.string().max(63).default(''),
  template: z.enum(['auto', 'android', 'node']).default('auto'),
})
export type Draft = z.infer<typeof draftSchema>
export const chatCommand = z.strictObject({
  action: z.literal('chat'),
  message: z.string().trim().min(1).max(21000),
  draft: draftSchema,
})

function title(s: string) {
  return s
    .trim()
    .replace(/^(?:під назвою|з назвою|назвою|named|called)\s+/iu, '')
    .replace(/^[«“"]|[»”"]$/gu, '')
    .trim()
}
export function chatTurn(base: string, raw: unknown) {
  const { draft: d, message: m } = chatCommand.parse(raw)
  if (/^(скасувати|скасуй|відміна|cancel|stop|no|стоп|ні)$/iu.test(m))
    return {
      draft: draftSchema.parse({}),
      reply: tr('intake.cancelled_you_can_start_again'),
    }
  const change = m.match(
    /^(назва|опис|папка|каталог|шаблон|name|description|folder|template)\s*[:=]\s*(.+)$/isu,
  )
  const start =
    /^(?:(?:please|будь ласка),?\s*)?(?:створи(?:ти)?|зроби|create)\s+(?:(?:новий|a|new)\s+)*(?:про[еє]кт|project)(?:\s*[:—-]?\s+|$)/iu
  if (change) {
    const [, key, value] = change
    if (/^(назва|name)$/iu.test(key)) d.name = title(value)
    else if (/^(опис|description)$/iu.test(key)) d.description = value.trim()
    else if (/^(каталог|папка|folder)$/iu.test(key)) d.slug = value.trim()
    else if (/^(node(?:\.js)?|android|андро[їи]д)$/iu.test(value.trim()))
      d.template = /^node/i.test(value) ? 'node' : 'android'
    else throw Error(tr('intake.choose_android_or_node_js'))
  } else if (!d.name || start.test(m)) {
    const text = m.replace(start, '').trim()
    const split = text.match(
      /^(.+?)(?:\s*[,.;:\n]\s*|\s+[—–-]\s+|\s+(?=(?:його |її )?(?:призначення|опис|purpose|description)\s))(?:(?:його |її )?(?:призначення|мета|опис|purpose|description)\s*[:—–-]?\s*)?(.+)$/isu,
    )
    d.name = title(split?.[1] ?? text)
    d.description = split?.[2]?.trim() ?? ''
    d.slug = ''
    d.template = 'auto'
  } else if (!d.description) d.description = m
  else if (!/^(так|створи|підтверджую|yes|confirm|create)$/iu.test(m))
    d.description += '\n' + m
  const parsed = draftSchema.safeParse(d)
  if (!parsed.success) throw Error(tr('intake.check_the_length_of_the_name'))
  if (!d.name)
    return { draft: d, reply: tr('intake.what_should_we_call_the_project') }
  if (!d.description)
    return {
      draft: d,
      reply:
        tr('intake.what_is_the_purpose_of') +
        d.name +
        tr('intake.this_will_be_the_first_task'),
    }
  const preview = projectDefaults(d.name, d.description, d)
  const path = join(base, '..', preview.slug)
  return {
    draft: d,
    preview,
    reply: [
      '«' +
        d.name +
        '» · ' +
        (preview.template === 'android' ? 'Android · Kotlin' : 'Node.js'),
      path,
      d.description,
      tr('intake.create_this_project_add_details_or'),
    ].join('\n'),
  }
}

export async function projectCli(
  base: string,
  command: string,
  args: string[],
) {
  const create = (draft: Draft) => {
    const input = projectCommand.parse({ action: 'create', ...draft })
    if (input.action !== 'create') throw Error(tr('intake.unknown_command'))
    const id = createProject(base, input.name, input.description, input)
    console.log(
      tr('intake.created') +
        join(base, '..', id) +
        tr('intake.first_task_pending_kosh_project') +
        id +
        ' status',
    )
  }
  if (command === 'create') {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        slug: { type: 'string' },
        template: { type: 'string' },
        description: { type: 'string' },
      },
    })
    const [name, ...rest] = positionals
    if (!name || (!values.description && !rest.length))
      throw Error(tr('intake.kosh_create_name_description_slug_my'))
    create(
      draftSchema.parse({
        name,
        description: values.description ?? rest.join(' '),
        slug: values.slug,
        template: values.template,
      }),
    )
    return
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  let draft = draftSchema.parse({}),
    ready = false
  console.log(tr('intake.kosh_describe_a_new_project_type'))
  rl.setPrompt('› ')
  rl.prompt()
  try {
    for await (const line of rl) {
      const m = line.trim()
      if (/^(вихід|exit|quit)$/iu.test(m)) break
      try {
        if (
          ready &&
          /^(так|створи|підтверджую|yes|confirm|create)$/iu.test(m)
        ) {
          create(draft)
          break
        }
        if (m) {
          const turn = chatTurn(base, { action: 'chat', message: m, draft })
          draft = turn.draft
          ready = !!turn.preview
          console.log(turn.reply)
        }
      } catch (e) {
        ready = false
        console.error(e instanceof Error ? e.message : tr('intake.error'))
      }
      rl.prompt()
    }
  } finally {
    rl.close()
  }
}
