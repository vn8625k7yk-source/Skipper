import { describe, expect, it } from 'vitest'
import { findPort, portList, tidyPortName } from './ports'

describe('ports', () => {
  it('tidies typed names', () => {
    expect(tidyPortName('  lerwick ')).toBe('Lerwick')
    expect(tidyPortName('kinlochbervie   harbour')).toBe('Kinlochbervie Harbour')
    expect(tidyPortName('stornoway-north')).toBe('Stornoway-North')
  })
  it('keeps added ports after the built-in ones, without duplicates', () => {
    expect(portList(['Lerwick', 'buckie'], ['Peterhead', 'Buckie'])).toEqual(['Peterhead', 'Buckie', 'Lerwick'])
    expect(findPort(['Peterhead', 'Lerwick'], ' LERWICK')).toBe('Lerwick')
    expect(findPort(['Peterhead'], 'Ullapool')).toBeNull()
  })
})
