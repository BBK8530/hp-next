/**
 * 实例级事件收发器。
 *
 * 每个设计器或渲染实例各持有一个，不挂全局对象，
 * 同页放多个实例也不会互相收到对方的事件。
 */
export type EventHandler<T> = (payload: T) => void;

export class Emitter<Events extends object> {
  private readonly handlers = new Map<keyof Events, Set<EventHandler<never>>>();

  /** 订阅事件，返回取消订阅函数 */
  on<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as EventHandler<never>);
    return () => this.off(event, handler);
  }

  /** 只触发一次，之后自动移除 */
  once<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): () => void {
    const wrapped: EventHandler<Events[K]> = (payload) => {
      this.off(event, wrapped);
      handler(payload);
    };
    return this.on(event, wrapped);
  }

  off<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): void {
    const set = this.handlers.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<never>);
    if (!set.size) this.handlers.delete(event);
  }

  emit<K extends keyof Events>(
    event: K,
    ...args: Events[K] extends void ? [] : [payload: Events[K]]
  ): void {
    const set = this.handlers.get(event);
    if (!set || !set.size) return;
    // 先复制一份：监听函数里取消订阅或新增订阅，都不影响这一轮。
    const list = Array.from(set) as EventHandler<Events[K]>[];
    const payload = args[0] as Events[K];
    let firstError: unknown;
    let hasError = false;
    for (const handler of list) {
      try {
        handler(payload);
      } catch (e) {
        // 一个监听报错不能挡住后面的监听，但要把错误抛给调用方。
        if (!hasError) {
          firstError = e;
          hasError = true;
        }
      }
    }
    if (hasError) throw firstError;
  }

  listenerCount(event: keyof Events): number {
    return this.handlers.get(event)?.size ?? 0;
  }

  clear(event?: keyof Events): void {
    if (event === undefined) this.handlers.clear();
    else this.handlers.delete(event);
  }
}
