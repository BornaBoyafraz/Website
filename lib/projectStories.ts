/**
 * What each project is, why it exists and how it works, in plain words, for the
 * room behind its door. Written from the projects' own READMEs and code: when a
 * project changes, change its story too. A project without a story has none,
 * and shows its short description instead.
 */
export type ProjectStory = {
  /** What it is, in one sentence a stranger understands (max ~140 characters) */
  lede: string;
  /** Why it exists, the problem it answers: one or two short paragraphs */
  why: string[];
  /** How it works, in order: 3 to 5 steps */
  how: { title: string; text: string }[];
  /** What it can do: 3 to 6 short points */
  can: string[];
  /** Languages, frameworks and tools really used, most important first (max 8) */
  made: string[];
  /** Numbers or results the project states, if any (max 4) */
  facts: { label: string; value: string }[];
};

/** By CityProject id (see cityProjects.ts and slug.ts). Not every id is here. */
export const PROJECT_STORIES: Record<string, ProjectStory> = {
  "lab-report-humanizer": {
    lede: "A web app that shows which phrases make a lab report sound written by AI, and rewords them while leaving the data alone.",
    why: [
      "Lab reports are formal and passive by convention, so the usual signs of AI writing hide well in them. And however the text is reworded, the measured data has to stay exactly as it was.",
      "No tool can prove that a text was written by AI, and this one says so. Its score counts habits of style and shows every one it found, so a person makes the call.",
    ],
    how: [
      {
        title: "Paste the report",
        text: "The score is worked out in the browser and changes as the text changes.",
      },
      {
        title: "Find the signs",
        text: "Patterns look for stock words, filler, inflated claims, vague sources and long dashes, and for sentences that are all about the same length.",
      },
      {
        title: "Show them",
        text: "Every phrase it found is marked in the text, with the reason on hover, and the score is broken down by kind.",
      },
      {
        title: "Reword it",
        text: "Fixed rules set numbers, units, formulas and citations aside, make small edits and list each one. Or a language model does a deeper rewrite.",
      },
      {
        title: "Score it again",
        text: "The new text gets its own score, so the difference is easy to see.",
      },
    ],
    can: [
      "Score a report from 0 to 100% for AI-sounding style",
      "Work without an API key when the fixed rules do the rewriting",
      "Rewrite with AI at three strengths: light, balanced or thorough",
      "Follow the author's own voice from a sample of their writing",
    ],
    made: ["TypeScript", "Next.js", "React", "Tailwind CSS", "Vercel AI SDK", "Vercel AI Gateway"],
    facts: [
      { label: "Signs of AI writing it looks for", value: "18" },
      { label: "Ways to rewrite", value: "2" },
      { label: "Libraries the scoring needs", value: "0" },
    ],
  },

  foreman: {
    lede: "A plugin for Claude Code that makes the AI work like a manager: it plans a job, hands out the parts and runs them side by side.",
    why: [
      "Claude Code is Anthropic's AI assistant for writing software. Foreman adds one idea to it: the assistant stops doing every task itself and starts managing.",
      "Handing out work has a price too, because every helper uses tokens, the units AI work is billed in. So each part goes to the cheapest helper that can still do it.",
    ],
    how: [
      {
        title: "Understand the goal",
        text: "It restates the request in one sentence, and asks a question only if the answer changes what gets built.",
      },
      {
        title: "Split the job",
        text: "It breaks the work into a few parts and marks which can run on their own and which have to wait.",
      },
      {
        title: "Pick the helpers",
        text: "Small parts are done on the spot. Next comes a ready-made skill, and a separate agent only when there is a real reason.",
      },
      {
        title: "Show the plan",
        text: "Every choice and its reason is printed first, so the plan can be changed before it costs anything.",
      },
      {
        title: "Run and report",
        text: "Independent parts run at the same time. The results become one answer, and a dated line goes into the project's log.",
      },
    ],
    can: [
      "Send out a researcher, a builder, a reviewer or a general worker",
      "Start from the /manage command or from a plain request",
      "Use other skills and agents that are already installed",
      "Read the log back at the start of the next session",
      "Say so when a job is too small to need managing",
    ],
    made: ["Claude Code plugin", "Markdown", "Python", "Bash", "GitHub Actions"],
    facts: [
      { label: "Helpers in the crew", value: "4" },
      { label: "Working at once", value: "3 to 5" },
      { label: "Steps in its routine", value: "7" },
    ],
  },

  antigen: {
    lede: "A small machine learning model that spots prompt injection: text written to make an AI assistant ignore its instructions.",
    why: [
      "An attack can be typed straight at an assistant, or hidden in a web page, an email or a code comment that it reads later. Like an antigen in the body, it is something foreign that should be flagged.",
      "Borna built it to learn by making a working one, so it also shows the clues behind each answer. It is a learning project, not a security product, trained on a few hundred examples written for it.",
    ],
    how: [
      {
        title: "Look for clues",
        text: "Hand-written checks search for override phrases, fake system markers, encoded text, and orders hidden in code comments, JSON or links.",
      },
      {
        title: "Look at the spelling",
        text: "It also weighs short runs of letters (character n-grams with TF-IDF), which catches odd spellings that the checks miss.",
      },
      {
        title: "Weigh it up",
        text: "Both go into a logistic regression, a simple model chosen because its decisions can be traced.",
      },
      {
        title: "Explain the answer",
        text: "The result is safe or an attack, with a score and the list of clues that led to it.",
      },
    ],
    can: [
      "Check a message, an email, a piece of a web page or a tool result",
      "Run as a small web page, as an API or from the command line",
      "Work offline on a laptop, with no API keys",
      "Catch a code word that was agreed earlier in a conversation",
      "Test itself on disguised attacks, such as look-alike letters",
    ],
    made: ["Python", "scikit-learn", "NumPy", "FastAPI", "JavaScript", "pytest"],
    facts: [
      { label: "Accuracy on examples kept apart", value: "~0.94" },
      { label: "Accuracy on a harder, hand-written set", value: "~0.97" },
      { label: "Labelled examples", value: "322" },
    ],
  },

  drake: {
    lede: "A small compiler, written from scratch, that picks a new plan for a language model's math as its text grows longer.",
    why: [
      "A language model writes one piece of text at a time, and looks back at all the earlier ones at every step. The work keeps growing, so the single fixed plan most compilers choose stops being the best one.",
      "Borna built it to learn how real ones such as TVM, XLA and TensorRT work. It runs on an ordinary laptop, so it shows that the answers stay correct. It does not measure a speedup.",
    ],
    how: [
      {
        title: "Draw the step",
        text: "One step of the model becomes a graph of operations, with the sizes left open so that one graph fits any length.",
      },
      {
        title: "Merge operations",
        text: "Neighbouring operations are joined into one, so that less data has to travel to memory and back.",
      },
      {
        title: "Sort by size",
        text: "While the model runs, each text length and batch size falls into a group. That choice is compiled to machine code with LLVM.",
      },
      {
        title: "Plan once",
        text: "The first time a group turns up, it gets its own plan, which is kept for the next time.",
      },
    ],
    can: [
      "Generate, compile and run its own LLVM code for matrix math",
      "Stack several model layers in one graph",
      "Remove operations that are repeated or never used",
      "Check that a graph is well formed before running it",
      "Test that merging operations never changes the answer",
    ],
    made: ["Python", "LLVM", "llvmlite", "NumPy", "pytest", "GitHub Actions"],
    facts: [
      { label: "Operations per layer, after merging", value: "16 to 10" },
      { label: "Automated tests", value: "101" },
    ],
  },

  opportunityos: {
    lede: "A web app where students keep their internships, scholarships and other applications, with every deadline, in one place.",
    why: [
      "Applications end up scattered over spreadsheets, notes, email and calendars. OpportunityOS puts them on one board, so it is clear what is still open and what is due next.",
    ],
    how: [
      {
        title: "Sign up",
        text: "Each student has an account and sees only their own list. Passwords are stored hashed, never as plain text.",
      },
      {
        title: "Add an opportunity",
        text: "An entry holds the company, the position, the deadline and a status, with room for a link and notes.",
      },
      {
        title: "Move it along",
        text: "The status goes from interested to preparing, applied, interview and offer, or ends at rejected or withdrawn.",
      },
      {
        title: "Watch the dates",
        text: "A deadline within a week shows the days left, and one that has passed is marked as overdue.",
      },
    ],
    can: [
      "Search by company, position or notes",
      "Show only the entries with one status",
      "Count what is tracked, still active and due in 14 days",
      "Edit or delete an entry at any time",
      "Fit phones as well as larger screens",
    ],
    made: ["Java", "Spring Boot", "Spring Security", "PostgreSQL", "JavaScript", "React", "Vite", "Docker"],
    facts: [
      { label: "Time to build the first version", value: "30 days" },
      { label: "Stages an application can be in", value: "7" },
    ],
  },

  codepulse: {
    lede: "A tool that reads a GitHub project's history and ranks the files most likely to cause bugs next, with the reasons.",
    why: [
      "Most tools that look for bugs read the code as it is now. CodePulse reads how it got there. A file changed 40 times in a month by six people has a story that the code alone does not tell.",
      "Borna built it alone for a hackathon. The scores are estimates from past patterns: they show where bugs have gathered before, not where they will certainly appear.",
    ],
    how: [
      {
        title: "Read the history",
        text: "For every commit it notes the files touched, the author, the lines changed and the message.",
      },
      {
        title: "Find past fixes",
        text: "Commits with words such as fix, bug or crash in their message are marked as bug fixes.",
      },
      {
        title: "Measure each file",
        text: "Each file gets 22 numbers: how often it changes, who works on it, what changes along with it and how complex it is.",
      },
      {
        title: "Train a model",
        text: "It goes back six months, and an XGBoost model learns which files needed a bug fix in the 30 days that followed.",
      },
      {
        title: "Explain the score",
        text: "SHAP values show which of those numbers pushed a file's score up.",
      },
    ],
    can: [
      "Work from the address of any public GitHub project",
      "Chart the ten riskiest files and map the whole codebase",
      "Open any file to see what drives its score",
      "Keep results for 24 hours, so a second look is quick",
      "Handle large projects by reading the newest 15,000 commits",
    ],
    made: ["Python", "XGBoost", "SHAP", "PyDriller", "pandas", "NetworkX", "FastAPI", "Plotly"],
    facts: [
      { label: "Signals measured per file", value: "22" },
      { label: "Days ahead it looks", value: "30" },
      { label: "First run on a project", value: "60 to 120 s" },
      { label: "Well-known projects it was tested on", value: "4" },
    ],
  },

  safewalk: {
    lede: "A walking map for Toronto that puts the fastest route next to another one, over a heatmap of reported incidents.",
    why: [
      "Map apps were made to save time. For someone on foot, the fastest route can still be poorly lit, isolated, or lead through streets with more reported incidents at night.",
      "SafeWalk puts that context on the map and gives no route a safety grade. It is calm information for choosing a way home, not a crime app and not a promise of safety.",
    ],
    how: [
      {
        title: "Enter the walk",
        text: "Type a start and a destination. Address suggestions favour the Toronto area.",
      },
      {
        title: "Ask for routes",
        text: "Google returns the walking routes. If there is only one, SafeWalk asks again through points to the north, south, east and west.",
      },
      {
        title: "Drop the repeats",
        text: "Routes that follow almost the same streets are removed, so the second one is a real alternative.",
      },
      {
        title: "Compare on the map",
        text: "Both show their time and distance, over a heatmap of Toronto Police open data in which serious incidents weigh more.",
      },
    ],
    can: [
      "Switch between the fastest route and the other one",
      "Say how many minutes longer the other route takes",
      "Turn the incident heatmap on and off",
      "Collect police, streetlight, transit and 311 data for the city",
    ],
    made: ["TypeScript", "Next.js", "React", "Google Maps", "Google Routes API", "Tailwind CSS", "Node.js", "SQLite"],
    facts: [
      { label: "Incidents on the heatmap", value: "70,275" },
      { label: "Built for", value: "TKS Moonshot 2026" },
    ],
  },

  debtguard: {
    lede: "An app that scores how risky a person's debt is today, and shows month by month what a decision would change.",
    why: [
      "Money trouble often builds slowly: a small shortfall each month, a payment that creeps up, savings that shrink. Budget apps show what was spent. They rarely show where it is heading.",
      "DebtGuard does that math ahead of time, so a new loan or an extra payment can be tried out before it is real. It is a planning aid, not financial advice.",
    ],
    how: [
      {
        title: "Enter six numbers",
        text: "Income, expenses, savings, total debt, interest rate and minimum payment.",
      },
      {
        title: "Get a risk score",
        text: "Fixed rules turn them into a score from 0 to 100 and name what drives it, such as thin savings or heavy payments.",
      },
      {
        title: "Try a change",
        text: "Take a loan, pay extra, refinance, earn or spend more or less, or add a one-time cost.",
      },
      {
        title: "Compare two futures",
        text: "Over 12, 24 or 36 months, one line shows what happens if nothing changes and the other what happens if it does.",
      },
      {
        title: "Read the verdict",
        text: "A decision score says whether the change helps, and a short text explains why. 50 means it makes no difference.",
      },
    ],
    can: [
      "Work back from a goal, such as being debt-free by a certain month",
      "Put up to three scenarios next to each other",
      "Answer questions about the numbers in a chat",
      "Save simulations to look at again",
      "Export a simulation as a PDF report",
    ],
    made: ["TypeScript", "Next.js", "React", "Supabase", "Claude API", "Python", "Tailwind CSS", "Recharts"],
    facts: [
      { label: "Numbers to enter", value: "6" },
      { label: "Risk score", value: "0 to 100" },
      { label: "Months it looks ahead", value: "up to 36" },
    ],
  },

  "q-neo": {
    lede: "A hackathon prototype that suggests what to do with the things people own: sell, repair, reuse or recycle them.",
    why: [
      "Everyday things often have value that their owners do not see. q-neo was made to show how a camera and a price estimate could help people pick the best next step for an item.",
      "This is the part people would see: the pages and a demo with sample data. Recognising items from a photo and pricing them live are still on the to-do list.",
    ],
    how: [
      {
        title: "Pick an item",
        text: "The demo has five to choose from: sneakers, an office chair, a laptop, a coffee machine and a winter jacket.",
      },
      {
        title: "See its numbers",
        text: "The page shows the item's condition, its estimated value, what a repair would cost and how much local demand there is.",
      },
      {
        title: "Check the score",
        text: "A single number, the Pivot Score, shows how confident the suggestion is.",
      },
      {
        title: "Get a suggestion",
        text: "In the demo, the answer is to sell the item or to fix it.",
      },
    ],
    can: [
      "Walk through the whole idea with sample items",
      "Show a mock-up of the version meant for companies",
      "Switch between a light and a dark look",
      "Fit phones as well as larger screens",
    ],
    made: ["JavaScript", "React", "Vite", "Tailwind CSS", "Framer Motion"],
    facts: [{ label: "Place at the hackathon", value: "Top 10" }],
  },

  "integrating-deep-reinforcement-learning-dynamic-markets": {
    lede: "An article about using deep reinforcement learning to make decisions in changing markets, not only to forecast them.",
    why: [
      "Traditional models forecast the market. The article looks at how machine learning and deep reinforcement learning can be combined into systems that make one decision after another on their own.",
      "In reinforcement learning, a program learns by trying actions and seeing what they lead to. The article covers four parts of such a system.",
    ],
    how: [
      {
        title: "Describe the market",
        text: "State representation: how to turn a market into something a program can read.",
      },
      {
        title: "Choose how to learn",
        text: "Model-based methods first learn how the market behaves. Model-free methods learn straight from results.",
      },
      {
        title: "Count the risk",
        text: "Risk-aware policies weigh what could be lost as well as what could be gained.",
      },
      {
        title: "Keep adapting",
        text: "Conditions change, so the system has to adjust along with them.",
      },
    ],
    can: [],
    made: [],
    facts: [],
  },

  "loveable-ai-user-growth-pitch": {
    lede: "A recorded pitch on how Loveable.ai could win more users through referrals.",
    why: [
      "The question is how Loveable.ai can bring in more users in a way that lasts. The answer it puts forward is referrals, where the people who already use a product bring in the next ones.",
    ],
    how: [],
    can: [],
    made: [],
    facts: [],
  },

  "ai-search-agent": {
    lede: "A desktop chat app that takes a question, searches the web and answers with the sources it found.",
    why: [
      "It puts web research into one chat window: ask, wait while it says it is thinking, and read what came back.",
      "The work behind it is done by fixed rules, not by a language model. They decide which sites to trust more, what to read on a page and which sentences to keep.",
    ],
    how: [
      {
        title: "Search",
        text: "The question goes to DuckDuckGo first. Google, if it has a key, and Wikipedia are the backups.",
      },
      {
        title: "Rank the sites",
        text: "Government, university and other well-regarded sites move to the top.",
      },
      {
        title: "Read the pages",
        text: "It opens the pages that allow it, removes menus, scripts and footers, and keeps the main text.",
      },
      {
        title: "Pick sentences",
        text: "For a summary, sentences with dates, percentages and large numbers come first, and repeats are dropped.",
      },
      {
        title: "Reply",
        text: "The chat lists up to eight sources, each with a title, a snippet and a link. If only one was found, it shows the summary instead.",
      },
    ],
    can: [
      "Keep the window responsive while it searches",
      "Run in a terminal as well",
      "Be built as an app for Mac or Windows",
      "Forget the chat when it closes: nothing is saved",
    ],
    made: ["Python", "Tkinter", "DuckDuckGo search", "Beautiful Soup", "Requests", "PyInstaller"],
    facts: [],
  },

  "calorie-tracker": {
    lede: "A desktop app for logging meals and seeing how the day's calories compare with a goal.",
    why: [
      "It is a simple way to write down meals, follow a goal and look back, with everything kept in plain files on the computer.",
      "The first version ran in a terminal and saved to text files. This one has a proper window, and still reads the old files.",
    ],
    how: [
      {
        title: "Set a goal",
        text: "Choose a daily goal, with separate ones for rest days and workout days.",
      },
      {
        title: "Log a meal",
        text: "Enter the calories, protein, carbs and fat, or look the calories up in the built-in food list.",
      },
      {
        title: "Check the day",
        text: "The dashboard shows the calories eaten, the calories left and a bar chart of the last seven days.",
      },
      {
        title: "Look back",
        text: "The history can be narrowed down by date, or searched by meal and notes.",
      },
    ],
    can: [
      "Edit or delete any meal",
      "Add new foods to the list",
      "Export everything as a JSON file",
      "Move between screens with keyboard shortcuts",
      "Fill itself with sample data to try it out",
    ],
    made: ["Python", "Tkinter"],
    facts: [{ label: "Foods in the built-in list", value: "998" }],
  },

  /* Older games, not on the street today. Whatever is public on GitHub gets a
     sign, so their stories are ready in case they come back. */

  "car-game": {
    lede: "A small arcade game: steer between three lanes and dodge the traffic for as long as possible.",
    why: [
      "Borna built it to practise the basics of making games: a game loop, sprites, collisions, and a challenge that grows.",
    ],
    how: [
      {
        title: "Change lanes",
        text: "The arrow keys, or A and D, move the car between three lanes.",
      },
      {
        title: "Dodge",
        text: "Pickups, trucks, taxis and vans come down the road in random lanes.",
      },
      {
        title: "Score",
        text: "Every vehicle that goes by is a point. Every five points, the traffic speeds up.",
      },
      {
        title: "Crash",
        text: "One hit ends the run. The space bar starts the next one.",
      },
    ],
    can: [
      "Pause and carry on",
      "Show the score, high score and level while playing",
      "Play a sound for a point and for a crash",
    ],
    made: ["Python", "Pygame"],
    facts: [
      { label: "Lanes", value: "3" },
      { label: "It speeds up every", value: "5 points" },
    ],
  },

  "flappy-bird": {
    lede: "Flappy Bird in space: tap the space bar to keep a small ship flying through the gaps.",
    why: [
      "A remake of a well-known game, with a spaceship in place of the bird and energy gates in place of the pipes.",
    ],
    how: [
      {
        title: "Fly",
        text: "The space bar lifts the ship, and gravity pulls it back down.",
      },
      {
        title: "Aim for the gap",
        text: "The gates come closer one after another, each with its gap at a random height.",
      },
      {
        title: "Score",
        text: "Each gate left behind is a point.",
      },
      {
        title: "Try again",
        text: "Hitting a pillar or the ground ends the round, and the space bar starts a new one.",
      },
    ],
    can: [
      "Keep the high score while the game is open",
      "Scroll two layers of stars at different speeds, for depth",
      "Play sounds for a jump, a point and a crash",
    ],
    made: ["Python", "Pygame"],
    facts: [],
  },

  "matching-game": {
    lede: "A memory game: find all the pairs of numbers on a board of face-down tiles, in as few turns as possible.",
    why: [
      "A classic that rewards a good memory, made with Python and Pygame. Every two tiles turned over count as a turn, so it pays to remember where each number was.",
    ],
    how: [
      {
        title: "Turn one tile",
        text: "Click a tile to flip it over and see its number.",
      },
      {
        title: "Turn another",
        text: "Click a second one to look for its pair.",
      },
      {
        title: "Match or miss",
        text: "A pair stays open in green. Two different numbers flip back after a moment.",
      },
      {
        title: "Clear the board",
        text: "The round ends when every pair is found, and the number of turns is the score.",
      },
    ],
    can: [
      "Remember the best score from round to round",
      "Start again at any time with one button",
      "Play a sound for a click and for a match",
    ],
    made: ["Python", "Pygame"],
    facts: [
      { label: "Board", value: "6 by 8" },
      { label: "Pairs to find", value: "24" },
    ],
  },

  packman: {
    lede: "A version of the classic maze game: eat every dot while four ghosts give chase.",
    why: [
      "A remake of an arcade classic in Python and Pygame. Borna later came back to it and added menus, a pause screen and a tidier display.",
    ],
    how: [
      {
        title: "Eat the dots",
        text: "The arrow keys steer through the maze. Clearing every dot wins the game.",
      },
      {
        title: "Avoid the ghosts",
        text: "Four ghosts follow the player, and each has its own rule for when to turn.",
      },
      {
        title: "Turn the tables",
        text: "After a power-up, the ghosts slow down for ten seconds and can be eaten for extra points.",
      },
      {
        title: "Watch the lives",
        text: "Being caught costs a life. The game is over when all three are gone.",
      },
    ],
    can: [
      "Keep the high score on the computer",
      "Pause, restart or quit from a menu",
      "Show the frame rate while playing",
    ],
    made: ["Python", "Pygame"],
    facts: [
      { label: "Ghosts", value: "4" },
      { label: "Lives", value: "3" },
    ],
  },
};
