import type { MailMessage, MailService } from './gmail';

const H = 3_600_000;

/** Made-up messages for trying Nova without an account. Always labelled as samples. */
export function sampleMail(now: number): MailMessage[] {
  const m = (id: string, threadId: string, hoursAgo: number, fromName: string, fromAddress: string, subject: string, body: string, o: Partial<MailMessage> = {}): MailMessage => ({
    id, threadId, fromName, fromAddress, subject, body, snippet: body.slice(0, 120), receivedAt: now - hoursAgo * H, sentByMe: false, unread: false, ...o,
  });
  const inDays = (n: number) => new Date(now + n * 24 * H).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  return [
    m('s1', 't1', 75, 'Me', 'me@example.com', 'Software internship application', 'Hi Dana, thank you for taking the time to talk. Is there any update?', { sentByMe: true }),
    m('s2', 't1', 26, 'Dana Whitlock (Larkspur)', 'dana.whitlock@larkspur.example', 'Re: Software internship application', 'Hi there,\nThanks for following up. The team enjoyed meeting you and we will share next steps by the end of the week.\nDana'),
    m('s3', 't2', 20, 'Brightwell Talent Team', 'talent@brightwell.example', 'Interview confirmation', `Hello,\nYour interview is confirmed for ${inDays(3)} at 2:30 PM EST. It will be a video call and should take 45 minutes.\nBrightwell Talent Team`),
    m('s4', 't3', 5, 'Prof. Helen Osei', 'h.osei@university.example', 'Project feedback', 'Good progress so far. Please add a short section on testing before the final submission.\nHelen', { unread: true }),
    m('s5', 't4', 2, 'Alex Romero', 'alex.romero@example.com', 'Saturday', 'Are we still on for climbing on Saturday? I booked the 11 AM slot.', { unread: true }),
  ];
}

export class DemoMail implements MailService {
  readonly demo = true;
  constructor(private now: () => number = Date.now, private all: (now: number) => MailMessage[] = sampleMail) {}

  /** Understands just enough of Gmail's search language to run the same code as the real thing. */
  async search(query: string, max = 5): Promise<MailMessage[]> {
    const from = /from:\(([^)]*)\)/.exec(query);
    const fromTerms = [...(from?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((x) => x[1]!.toLowerCase());
    const terms = [...query.replace(/from:\([^)]*\)/, '').matchAll(/"([^"]+)"/g)].map((x) => x[1]!.toLowerCase());
    return this.all(this.now())
      .filter((m) => {
        const f = `${m.fromName} ${m.fromAddress}`.toLowerCase();
        const h = `${f} ${m.subject} ${m.body}`.toLowerCase();
        return !m.sentByMe && (!/is:unread/.test(query) || m.unread) && fromTerms.every((t) => f.includes(t)) && terms.every((t) => h.includes(t));
      })
      .sort((a, b) => b.receivedAt - a.receivedAt)
      .slice(0, max);
  }

  async thread(id: string): Promise<MailMessage[]> {
    return this.all(this.now()).filter((m) => m.threadId === id).sort((a, b) => a.receivedAt - b.receivedAt);
  }
}
