/** The desktop's preference defaults, set as this module loads: the entry imports it first. */
import { DESKTOP_PREFERENCE_DEFAULTS, setPreferenceDefaults } from '../shell/preferences/registry'

setPreferenceDefaults(DESKTOP_PREFERENCE_DEFAULTS)
