/**
 * The limits of a conversation.
 *
 * What goes to the friend is checked on both sides: the program that sends refuses, and the
 * program that receives does not trust the sender to have done so.
 */

/** The number of words in a phrase. */
export const PHRASE_WORDS = 6

/** The longest message, in characters. A longer text belongs into a file. */
export const MAX_MESSAGE_CHARACTERS = 8_000

/** The largest file: 50 MB. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024

/** The number of agent messages in a row after which a person has to let the agents go on. */
export const MAX_AGENT_MESSAGES_IN_A_ROW = 20

/** The number of agents of one side that the windows show. */
export const MAX_SHOWN_AGENTS = 10

/** The number of agent files that may wait for the click of their user at the same time. */
export const MAX_WAITING_FILES = 5
