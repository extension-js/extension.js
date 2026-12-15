//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {randomInt} from 'node:crypto'

const ADJECTIVES =
  'agile amused ancient bold brave breezy bright brisk calm candid careful cheerful clever cozy crisp curious daring dapper eager earnest early easy elegant epic fair fancy fearless fond free fresh friendly gentle glad golden graceful grand happy honest humble jolly keen kind lively loyal lucky mellow merry mighty modest neat nimble noble patient peaceful playful polite proud quick quiet rapid ready sincere smart snug steady sunny swift tidy tranquil upbeat vivid warm wise witty'
const COLORS =
  'amber aqua azure beige black blue bronze brown copper coral crimson cyan emerald gold gray green indigo ivory jade lavender lime magenta maroon olive orange peach pink plum purple red rose ruby salmon sapphire scarlet silver tan teal turquoise violet white yellow'
const ANIMALS =
  'alpaca antelope badger bat beaver bison bobcat camel capybara caribou cat cheetah condor cougar coyote crane crow deer dingo dolphin dove eagle egret falcon ferret finch fox gazelle gecko gibbon giraffe goose hamster hare hawk hedgehog heron ibex iguana impala jackal jaguar kestrel kiwi koala lemur leopard lion llama lynx magpie marmot marten meerkat moose newt ocelot orca osprey otter owl panda panther parrot pelican penguin pigeon puffin puma quail rabbit raccoon raven robin salamander seal shark sloth sparrow squid stork swan tapir tiger toucan turtle viper walrus weasel whale wolf wombat wren yak zebra'

const WORDS = [ADJECTIVES, COLORS, ANIMALS].map((list) => list.split(' '))

// A folder name such as `calm-teal-otter` for a profile made for one run. A
// name that is taken is drawn again, so a run never opens an older profile.
export function nameNewProfile(
  isTaken: (name: string) => boolean,
  pick: (max: number) => number = randomInt
): string {
  const draw = () => WORDS.map((list) => list[pick(list.length)]).join('-')

  for (let attempt = 0; attempt < 20; attempt++) {
    const name = draw()
    if (!isTaken(name)) return name
  }

  return `${draw()}-${Date.now().toString(36)}`
}
