// Everything the owner reads, in the bot, on the settings page and in the
// terminal. No server imports here: the settings page uses this file too.
const en = {
  yes: "Yes",
  no: "No",
  done: "Done",
  skip: "Skip",
  more: "More",
  moreAdded: "More · the agent has added something",
  added: "The agent has also written:",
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
  feed: {
    overview: "Overview",
    howTo: (bot: string) =>
      "One group can show all your projects, each in a topic of its own. Turn on topics in the group, make the bot an administrator who may manage topics and pin messages, and send /projects@" +
      bot +
      " there.",
    noTopics: (title: string, bot: string) =>
      "“" +
      title +
      "” has no topics. Turn them on in the settings of the group and send /projects@" +
      bot +
      " again.",
    rights: (title: string, bot: string) =>
      "I need two rights in “" +
      title +
      "”: to manage topics and to pin messages. Make me an administrator with these rights and send /projects@" +
      bot +
      " again.",
    choose: (title: string) =>
      "Show the state and the results of all projects in “" + title + "”?",
    people: (count: number) =>
      "People in this group, with you and the bot: " + count + ".",
    warning:
      "All of them will see the names of your projects, what your agents report and the address of your BB. I make a topic for every project that has worked within a week, and for others when they start.",
    connect: "Connect",
    connected: (title: string, bot: string) =>
      "Done. The topics will appear in “" +
      title +
      "” within a few minutes. Mute and unmute each of them in Telegram as you like. When you delete a topic, it stays away until you send /projects@" +
      bot +
      " there again. You can disconnect everything in the settings of Greenlight in BB.",
    failedNow: "That did not work. Send the command in the group again.",
    starting: "I am looking at your projects.",
    empty: "No project has worked within a week.",
    checked: (time: string) => "Checked: " + time,
    working: (count: number) => "working: " + count,
    waiting: (count: number) => "waiting for you: " + count,
    broken: (count: number) => "stopped with an error: " + count,
    quiet: (time: string) => "quiet since " + time,
    idle: "Nobody is working now.",
    last: (time: string) => "Latest result, " + time + ":",
    board: (doing: number, todo: number) =>
      "On the board: in progress " + doing + ", to do " + todo + ".",
    failed: "The thread has stopped with an error.",
    cut: "The rest is in BB.",
    thread: "a thread",
    outside: "Outside of projects",
    requests: " · requests come there too",
    unconfirmed: (name: string, bot: string) =>
      "Telegram did not confirm the topic “" +
      name +
      "”, so I have stopped trying. To try again, send /projects@" +
      bot +
      " in the group. If the topic is there already, delete it first.",
    line: (title: string, count: number) =>
      "All projects → " + title + " · topics: " + count,
    lost: (title: string) =>
      "All projects → " +
      title +
      ": Telegram does not let the bot write there. Check that it is an administrator who may manage topics and pin messages.",
    lostNow: (title: string, bot: string) =>
      "I cannot write to “" +
      title +
      "” any more, so there is no news of your projects. Check that I am an administrator there who may manage topics and pin messages. I try again every ten minutes, or at once when you send /projects@" +
      bot +
      " there.",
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
    feedTitle: "All projects in one group",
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
  done: "Готово",
  skip: "Пропустить",
  more: "Подробнее",
  moreAdded: "Подробнее · агент дописал",
  added: "Агент ещё написал:",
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
  feed: {
    overview: "Обзор",
    howTo: (bot) =>
      "В одной группе можно видеть все проекты, каждый в своей теме. Включите в группе темы, сделайте бота администратором с правами на управление темами и закрепление сообщений и отправьте там /projects@" +
      bot +
      ".",
    noTopics: (title, bot) =>
      "В «" +
      title +
      "» не включены темы. Включите их в настройках группы и ещё раз отправьте /projects@" +
      bot +
      ".",
    rights: (title, bot) =>
      "В «" +
      title +
      "» мне нужны два права: управление темами и закрепление сообщений. Сделайте меня администратором с этими правами и ещё раз отправьте /projects@" +
      bot +
      ".",
    choose: (title) =>
      "Показывать состояние и итоги всех проектов в «" + title + "»?",
    people: (count) => "Участников в группе, считая вас и бота: " + count + ".",
    warning:
      "Все они увидят названия проектов, отчёты агентов и адрес вашего BB. Я создам тему для каждого проекта, который работал за последнюю неделю, а для остальных — когда они начнут работать.",
    connect: "Подключить",
    connected: (title, bot) =>
      "Готово. Темы появятся в «" +
      title +
      "» в течение нескольких минут. Звук каждой включайте и выключайте в Telegram. Удалённую тему я не создам заново, пока вы ещё раз не отправите там /projects@" +
      bot +
      ". Отключить всё можно в настройках Greenlight в BB.",
    failedNow: "Не получилось. Отправьте команду в группе ещё раз.",
    starting: "Смотрю, что происходит в проектах.",
    empty: "За последнюю неделю ни один проект не работал.",
    checked: (time) => "Проверено: " + time,
    working: (count) => "работают: " + count,
    waiting: (count) => "ждут вас: " + count,
    broken: (count) => "остановились с ошибкой: " + count,
    quiet: (time) => "тихо с " + time,
    idle: "Сейчас никто не работает.",
    last: (time) => "Последний итог, " + time + ":",
    board: (doing, todo) =>
      "На доске: в работе " + doing + ", к выполнению " + todo + ".",
    failed: "Тред остановился с ошибкой.",
    cut: "Продолжение в BB.",
    thread: "тред",
    outside: "Вне проектов",
    requests: " · согласования тоже там",
    unconfirmed: (name, bot) =>
      "Telegram не подтвердил тему «" +
      name +
      "», и я перестал пробовать. Чтобы попробовать ещё раз, отправьте в группе /projects@" +
      bot +
      ". Если тема уже появилась, сначала удалите её.",
    line: (title, count) => "Все проекты → " + title + " · тем: " + count,
    lost: (title) =>
      "Все проекты → " +
      title +
      ": Telegram не даёт боту писать туда. Проверьте, что он администратор с правами на управление темами и закрепление сообщений.",
    lostNow: (title, bot) =>
      "Больше не могу писать в «" +
      title +
      "», поэтому новостей о проектах нет. Проверьте, что я там администратор с правами на управление темами и закрепление сообщений. Пробую снова каждые десять минут или сразу, если отправить там /projects@" +
      bot +
      ".",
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
    feedTitle: "Все проекты в одной группе",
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
// The group that shows all projects.
export type FeedStatus = {
  title: string;
  topics: number;
  lost: boolean;
  requests: boolean;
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
  feed?: FeedStatus;
};
export const roomLine = (t: Texts, { name, title, lost }: RoomStatus) =>
  t.rooms[lost ? "lost" : "line"](name, title);
export const feedLine = (t: Texts, feed: FeedStatus) =>
  feed.lost
    ? t.feed.lost(feed.title)
    : t.feed.line(feed.title, feed.topics) +
      (feed.requests ? t.feed.requests : "");
// The same lines on the settings page and in the terminal.
export function statusLines(status: Status) {
  const { language, state, bot, queue, trouble, open, unsent, rooms, feed } =
    status;
  const t = texts[language];
  const first =
    state === "running" ? t.state.running(bot?.username ?? "") : t.state[state];
  if (!["running", "retrying"].includes(state)) return [first];
  const all = feed ? [feedLine(t, feed)] : [];
  if (!queue) return [first, ...all];
  return [
    first,
    trouble === "noQueue"
      ? t.queue.noQueue(queue)
      : trouble
        ? t.queue[trouble]
        : t.queue.open(queue, open),
    ...(unsent ? [t.queue.unsent(unsent)] : []),
    ...rooms.map((room) => roomLine(t, room)),
    ...all,
  ];
}
