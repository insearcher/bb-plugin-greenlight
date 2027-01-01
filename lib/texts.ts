// Everything the owner reads, in the bot, on the settings page and in the
// terminal. No server imports here: the settings page uses this file too.
const en = {
  yes: "Yes",
  no: "No",
  open: "Open in BB",
  cut: "This text is not complete. The task in BB has all of it.",
  filesFollow: (names: string) => "Files below: " + names,
  ownWords: "For any other answer, reply to this message with text or voice.",
  passed: "The agent has got it.",
  tookOver:
    "The thread that asked has been replaced. The one that leads the project now has got it.",
  notPassed:
    "Saved in the task, but BB does not show that the agent has got it. Check the agent's thread in BB.",
  changed: "The agent has changed the request. A new card will follow.",
  answered: "Already answered in BB, or withdrawn.",
  notSent: (answer: string) => "Not sent: " + answer,
  filesLost: (names: string) =>
    "Could not attach: " + names + ". Open the task in BB to see them.",
  refused: "BB did not accept the answer. Try again or answer in BB.",
  closed: "This request is closed.",
  notOwner: "Only the owner of the bot can answer.",
  anonymous:
    "This answer was not sent: an anonymous message does not show who wrote it. Press a button, or turn off “Remain anonymous” in your admin rights and reply again.",
  cameHome: (title: string) =>
    "This request is here because its card in “" +
    title +
    "” did not arrive or has disappeared. Check that the bot is still there and may write.",
  late: "This request is closed, so your answer was not sent. Write to the agent in BB.",
  tooLong: "The answer is longer than 4000 characters. Write it in BB.",
  unheard:
    "Could not make out the recording. Check that voice input works in BB, or reply with text.",
  replyHint:
    "Reply to the card you want to answer: press and hold it, then choose Reply.",
  hello:
    "Done. When an agent needs your decision, the request comes here with Yes and No buttons.",
  rooms: {
    topic: "topic",
    howTo: (bot: string) =>
      "Requests of one project can come to a group of their own. Add the bot to the group and send /approvals@" +
      bot +
      " there. In a group with topics, send it in the topic you want. Then choose the project in your own dialog with the bot.",
    choose: (title: string) => "Whose requests should come to “" + title + "”?",
    warning:
      "Everybody in that group will see the text of the requests, their files, your answers and the address of your BB. Only you can answer.",
    open: "This group is public: anybody in Telegram can read it.",
    moves: (name: string) => name + " · already connected",
    likely: "These projects have sent requests before.",
    all: "All projects",
    cancel: "Cancel",
    canceled: "Nothing has changed.",
    expired: "This list is out of date. Send the command in the group again.",
    hello: (name: string) =>
      "Approval requests of the project “" +
      name +
      "” will come here. Only the owner of the bot can answer them.",
    connected: (name: string, title: string) =>
      "New requests of the project “" +
      name +
      "” will come to “" +
      title +
      "”. The cards that are already here stay here. You can disconnect it in the settings of Greenlight in BB.",
    closed: (title: string, bot: string) =>
      "I cannot write to “" +
      title +
      "”, so nothing is connected. Let me send messages there and send /approvals@" +
      bot +
      " again.",
    noProjects: "There are no projects in BB yet.",
    anonymous:
      "An anonymous message does not show who wrote it. Turn off “Remain anonymous” in your admin rights and send the command again.",
    line: (name: string, title: string) => name + " → " + title,
    lost: (name: string, title: string) =>
      name +
      " → " +
      title +
      ": Telegram did not accept the last card there, it came to your dialog with the bot. Check that the bot is in the group and may write.",
  },
  state: {
    off: "The bot is switched off in the settings.",
    key: "Paste the key of your bot in the settings of this plugin.",
    badKey: "Telegram does not accept this key. Copy it from @BotFather again.",
    conflict:
      "Another program already uses this bot. Create a separate bot for Greenlight.",
    connecting: "Connecting to Telegram…",
    pairing: "The bot does not know its owner yet.",
    running: (bot: string) => "@" + bot + " is working.",
    retrying: "Telegram does not answer. Trying again.",
  },
  queue: {
    open: (queue: string, count: number) =>
      "Queue " + queue + " · waiting for you: " + count,
    noTasks:
      "The Tasks plugin is not running. Turn it on in the BB settings, under Plugins. Until then requests stay in BB.",
    noQueue: (queue: string) =>
      "BB Tasks has no " +
      (queue.includes("-") ? "task " : "project with the prefix ") +
      queue +
      ".",
    down: "BB Tasks does not answer. Requests stay in BB, trying again.",
    unsent: (count: number) =>
      "Telegram did not confirm some cards: " +
      count +
      ". They will be sent again.",
  },
  page: {
    roomsTitle: "Projects with a chat of their own",
    disconnect: "Disconnect",
    title: "Connection",
    loading: "Loading…",
    silent: "The plugin does not respond. Check that it is enabled.",
    failed: "That did not work. Try again in a few seconds.",
    found: (name: string, bot: string) =>
      "The key works: this is " +
      name +
      " (@" +
      bot +
      "). Now show the bot who you are.",
    getLink: "Get the link",
    openBot: (bot: string) => "Open @" + bot + " in Telegram",
    pressStart: "and press Start.",
    expires: (time: string) =>
      "The link works once and expires at " +
      time +
      ". Whoever presses Start first becomes the owner of the bot.",
    createQueue: "Create the queue",
    release: "Change the owner",
    releaseNote:
      "The bot will forget you and its open cards. Tasks in BB stay. You will need a new link.",
    releaseYes: "Forget me",
    releaseNo: "Keep",
  },
};
export type Texts = typeof en;

const ru: Texts = {
  yes: "Да",
  no: "Нет",
  open: "Открыть в BB",
  cut: "Текст показан не целиком. Полностью он в задаче BB.",
  filesFollow: (names) => "Файлы следом: " + names,
  ownWords: "Другой ответ напишите или наговорите в ответ на это сообщение.",
  passed: "Агент получил ответ.",
  tookOver:
    "Тред, который спрашивал, сменился. Ответ получил тот, кто ведёт проект сейчас.",
  notPassed:
    "Ответ записан в задачу, но не видно, что агент его получил. Проверьте тред агента в BB.",
  changed: "Агент изменил запрос. Сейчас придёт новая карточка.",
  answered: "Ответ уже есть в BB, или запрос снят.",
  notSent: (answer) => "Не передано: " + answer,
  filesLost: (names) =>
    "Не удалось приложить: " + names + ". Посмотрите в задаче BB.",
  refused: "BB не принял ответ. Попробуйте ещё раз или ответьте в BB.",
  closed: "Этот запрос уже закрыт.",
  notOwner: "Отвечать может только владелец бота.",
  anonymous:
    "Ответ не передан: по анонимному сообщению не видно, кто его написал. Нажмите кнопку или выключите «Анонимность» в своих правах администратора и ответьте ещё раз.",
  cameHome: (title) =>
    "Запрос пришёл сюда, потому что карточка в «" +
    title +
    "» не дошла или пропала. Проверьте, что бот остался в группе и может писать.",
  late: "Этот запрос уже закрыт, ответ агенту не передан. Напишите ему в BB.",
  tooLong: "Ответ длиннее 4000 знаков. Напишите его в BB.",
  unheard:
    "Не удалось разобрать запись. Проверьте голосовой ввод в BB или ответьте текстом.",
  replyHint:
    "Ответьте на нужную карточку: нажмите на неё, удерживайте и выберите «Ответить».",
  hello:
    "Готово. Когда агенту понадобится ваше решение, запрос придёт сюда с кнопками «Да» и «Нет».",
  rooms: {
    topic: "тема",
    howTo: (bot) =>
      "Запросы одного проекта могут приходить в отдельную группу. Добавьте в неё бота и отправьте там /approvals@" +
      bot +
      ". Если в группе есть темы, отправьте команду в нужной теме. Потом выберите проект в личном чате с ботом.",
    choose: (title) => "Запросы какого проекта присылать в «" + title + "»?",
    warning:
      "Все участники этой группы увидят текст запросов, файлы, ваши ответы и адрес вашего BB. Отвечать сможете только вы.",
    open: "Это публичная группа, её может читать кто угодно в Telegram.",
    moves: (name) => name + " · уже подключён",
    likely: "Здесь проекты, от которых уже были запросы.",
    all: "Все проекты",
    cancel: "Отмена",
    canceled: "Ничего не изменилось.",
    expired: "Этот список устарел. Отправьте команду в группе ещё раз.",
    hello: (name) =>
      "Сюда будут приходить согласования проекта «" +
      name +
      "». Отвечать на них может только владелец бота.",
    connected: (name, title) =>
      "Новые запросы проекта «" +
      name +
      "» будут приходить в «" +
      title +
      "». Карточки, которые уже пришли сюда, здесь и останутся. Отключить можно в настройках Greenlight в BB.",
    closed: (title, bot) =>
      "Не могу писать в «" +
      title +
      "», поэтому ничего не подключено. Разрешите мне отправлять там сообщения и ещё раз отправьте /approvals@" +
      bot +
      ".",
    noProjects: "В BB пока нет проектов.",
    anonymous:
      "По анонимному сообщению не видно, кто его написал. Выключите «Анонимность» в своих правах администратора и отправьте команду ещё раз.",
    line: (name, title) => name + " → " + title,
    lost: (name, title) =>
      name +
      " → " +
      title +
      ": Telegram не принял там последнюю карточку, она пришла в личный чат с ботом. Проверьте, что бот в группе и может писать.",
  },
  state: {
    off: "Бот выключен в настройках.",
    key: "Вставьте ключ бота в настройках этого плагина.",
    badKey:
      "Telegram не принимает этот ключ. Скопируйте его в @BotFather ещё раз.",
    conflict:
      "Этим ботом уже пользуется другая программа. Создайте для Greenlight отдельного бота.",
    connecting: "Подключаюсь к Telegram…",
    pairing: "Бот ещё не знает владельца.",
    running: (bot) => "@" + bot + " работает.",
    retrying: "Telegram не отвечает. Пробую снова.",
  },
  queue: {
    open: (queue, count) => "Очередь " + queue + " · ждут ответа: " + count,
    noTasks:
      "Плагин Tasks не запущен. Включите его в настройках BB, в разделе Plugins. До этого запросы остаются в BB.",
    noQueue: (queue) =>
      "В BB Tasks нет " +
      (queue.includes("-") ? "задачи " : "проекта с префиксом ") +
      queue +
      ".",
    down: "BB Tasks не отвечает. Запросы остаются в BB, пробую снова.",
    unsent: (count) =>
      "Telegram не подтвердил карточки: " + count + ". Отправлю их ещё раз.",
  },
  page: {
    roomsTitle: "Проекты с отдельным чатом",
    disconnect: "Отключить",
    title: "Подключение",
    loading: "Загружаю…",
    silent: "Плагин не отвечает. Проверьте, что он включён.",
    failed: "Не получилось. Попробуйте ещё раз через несколько секунд.",
    found: (name, bot) =>
      "Ключ подошёл: это " +
      name +
      " (@" +
      bot +
      "). Теперь покажите боту, кто вы.",
    getLink: "Получить ссылку",
    openBot: (bot) => "Откройте @" + bot + " в Telegram",
    pressStart: "и нажмите Start.",
    expires: (time) =>
      "Ссылка одноразовая и действует до " +
      time +
      ". Владельцем станет тот, кто первым нажмёт Start.",
    createQueue: "Создать очередь",
    release: "Сменить владельца",
    releaseNote:
      "Бот забудет вас и открытые карточки. Задачи в BB останутся. Понадобится новая ссылка.",
    releaseYes: "Забыть меня",
    releaseNo: "Оставить",
  },
};

export const languages = ["en", "ru"] as const;
export type Language = (typeof languages)[number];
export const texts: Record<Language, Texts> = { en, ru };

export const states = [
  "off",
  "key",
  "badKey",
  "conflict",
  "connecting",
  "pairing",
  "running",
  "retrying",
] as const;
export type State = (typeof states)[number];
export const troubles = ["noTasks", "noQueue", "down"] as const;
export type Trouble = (typeof troubles)[number];

// A project whose requests come to a group.
export type RoomStatus = {
  project: string;
  name: string;
  title: string;
  lost: boolean;
};
export type Status = {
  language: Language;
  state: State;
  bot?: { name: string; username: string };
  queue: string;
  trouble?: Trouble;
  // Cards that wait for an answer and cards that Telegram has not confirmed.
  open: number;
  unsent: number;
  rooms: RoomStatus[];
};
export const roomLine = (t: Texts, { name, title, lost }: RoomStatus) =>
  t.rooms[lost ? "lost" : "line"](name, title);
// The same lines on the settings page and in the terminal.
export function statusLines(status: Status) {
  const { language, state, bot, queue, trouble, open, unsent, rooms } = status;
  const t = texts[language];
  const first =
    state === "running" ? t.state.running(bot?.username ?? "") : t.state[state];
  if (!["running", "retrying"].includes(state) || !queue) return [first];
  return [
    first,
    trouble === "noQueue"
      ? t.queue.noQueue(queue)
      : trouble
        ? t.queue[trouble]
        : t.queue.open(queue, open),
    ...(unsent ? [t.queue.unsent(unsent)] : []),
    ...rooms.map((room) => roomLine(t, room)),
  ];
}
