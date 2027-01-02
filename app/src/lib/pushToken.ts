// WP60 §A4, FC23: het token van dit toestel vragen en het toestel stil zetten.
// Puur: het systeem komt als argument binnen (data/push.ts).
//
// Zonder goede verbinding duurt afmelden bij het systeem tot 30 seconden, en het
// kan dan alsnog lukken. Een nieuw token vragen we pas daarna: anders haalt de
// late afmelding dat weg.

export type PushSystem<T> = {
  /** Klaarmaken voor meldingen (het kanaal op Android). */
  channel(): Promise<void>;
  /** Alleen Android: houdt dit toestel berichten tegen? */
  gate: { isReceiving(): Promise<boolean>; setReceiving(receiving: boolean): Promise<void> } | null;
  /** Haal weg wat er al staat. */
  dismiss(): Promise<void>;
  /** Het token vervalt, en daarmee wat er nog voor wachtte. */
  forget(): Promise<void>;
  deviceToken(): Promise<T>;
  expoToken(deviceToken: T): Promise<string>;
};

export function createPushToken<T>(system: PushSystem<T>): { token(): Promise<string>; stop(): Promise<void> } {
  const { gate } = system;
  // Hoe vaak dit toestel stil werd gezet, en alle keren die nog lopen.
  let stops = 0;
  let stopping: Promise<unknown> = Promise.resolve();

  // Alle afmeldingen die nog lopen.
  let forgetting: Promise<unknown> = Promise.resolve();
  function forget(): Promise<void> {
    const work = system.forget();
    forgetting = Promise.allSettled([forgetting, work]);
    return work;
  }

  async function prepare(still: () => void): Promise<void> {
    await stopping;
    await forgetting;
    await system.channel();
    if (!gate || (await gate.isReceiving())) return;
    // Firebase bewaart berichten voor een toestel zonder internet. Met een nieuw
    // token vervallen die: anders komen ze bij het volgende account alsnog.
    still();
    await forget();
    still();
    await gate.setReceiving(true);
  }

  // Eén tegelijk: wie intussen ook een token wil, wacht op dezelfde afmelding.
  let preparing: { stops: number; work: Promise<void> } | null = null;

  async function token(): Promise<string> {
    const before = stops;
    const still = () => {
      if (before !== stops) throw new Error("Intussen stil gezet.");
    };
    if (preparing?.stops !== before) {
      const mine = { stops: before, work: prepare(still) };
      preparing = mine;
      const done = () => {
        if (preparing === mine) preparing = null;
      };
      mine.work.then(done, done);
    }
    await preparing?.work;
    still();
    return system.expoToken(await system.deviceToken());
  }

  /** Dit toestel toont niets meer, ook zonder internet en met de app dicht. */
  function stop(): Promise<void> {
    stops++;
    const work = (async () => {
      // Op Android mislukt het afmelden zonder internet; de module houdt alles tegen.
      if (gate) await gate.setReceiving(false);
      await system.dismiss();
      await forget().catch((error: unknown) => {
        if (!gate) throw error;
      });
    })();
    stopping = Promise.allSettled([stopping, work]);
    return work;
  }

  return { token, stop };
}
