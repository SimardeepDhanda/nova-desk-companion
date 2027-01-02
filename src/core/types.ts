export type TaskRange = 'today' | 'overdue' | 'tomorrow' | 'upcoming';
export type TaskAction = 'done' | 'delete' | 'move' | 'rename';
export type WeatherWhen = 'now' | 'today' | 'tomorrow';
export type MailKind = 'reply_check' | 'latest' | 'unread' | 'event_time' | 'search';

/** Everything Nova can be asked to do. The router is the only thing that creates these. */
export type Intent =
  | { type: 'get_time' }
  | { type: 'get_date' }
  | { type: 'get_weather'; when: WeatherWhen; aspect: 'general' | 'rain' | 'clothes' }
  | { type: 'list_tasks'; range: TaskRange }
  | { type: 'add_task'; text: string; reminder: boolean }
  | { type: 'edit_task'; action: TaskAction; name: string; to: string; /** False when the words might not be about a task at all. */ sure: boolean; text: string; /** Several tasks at once. */ scope?: TaskRange | 'shown'; all?: boolean }
  | { type: 'undo' }
  | { type: 'mail'; kind: MailKind; who: string; topic: string }
  | { type: 'start_timer'; seconds: number; label: string }
  | { type: 'stop_timer' }
  | { type: 'timer_status' }
  | { type: 'start_pomodoro' }
  | { type: 'calc'; expression: string; value: number }
  | { type: 'convert'; value: number; from: string; to: string; result: number }
  | { type: 'smalltalk'; key: SmallTalkKey; topic?: FactTopic }
  | { type: 'brief' }
  | { type: 'stop' }
  | { type: 'sleep' }
  | { type: 'wake' }
  | { type: 'mute' }
  | { type: 'yes' }
  | { type: 'no' }
  | { type: 'unsupported'; what: 'mail_write' | 'all_tasks' | 'other' }
  | { type: 'clarify'; about: 'task_text' | 'timer_length' | 'mail_who' }
  | { type: 'chat'; text: string };

export type FactTopic = 'space' | 'animals' | 'science' | 'food' | 'world';

export type SmallTalkKey =
  | 'hello' | 'morning' | 'night' | 'thanks' | 'how_are_you' | 'who_are_you' | 'what_can_you_do'
  | 'joke' | 'fact' | 'love' | 'dance' | 'coin' | 'dice' | 'bye' | 'sorry' | 'compliment' | 'motivate';

export interface Routed {
  intent: Intent;
  /**
   * True when nothing the person could still say would usefully change the request,
   * so Nova can answer without waiting out the full end-of-speech pause.
   */
  complete: boolean;
}

export type Mood =
  | 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy' | 'confused'
  | 'sleeping' | 'waking' | 'error' | 'muted' | 'dancing'
  | 'reading' | 'writing' | 'working' | 'organizing' | 'weather' | 'sharing';

export interface Card {
  kind: 'tasks' | 'mail' | 'weather' | 'note';
  title: string;
  source: string;
  /** Set for sample data, so it can never be mistaken for the real account. */
  demo?: boolean;
  /** For the weather: what Nova holds or wears. */
  scene?: 'rain' | 'sun' | 'snow' | 'cloud';
  rows: { main: string; sub?: string; href?: string; end?: string; icon?: 'sun' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog' }[];
}

export interface Reply {
  say: string;
  mood?: Mood;
  card?: Card;
  /** Listen again straight away, because Nova asked something. */
  expectReply?: boolean;
}
