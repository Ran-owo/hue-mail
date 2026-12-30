import type { ResearchTodo } from './research.ts'

export interface RevisionItem {
  text: string
  done: boolean
  response: string
}

export interface RevisionInput {
  accountId: number
  messageRowId: number
  msgid: string
  threadId: number
  project: string
  title: string
  deadlineText: string
  items: RevisionItem[]
  keywords: string
  todoId?: number
}

export interface RevisionRecord extends RevisionInput {
  todoId: number
  todo: ResearchTodo
}
