export const tableFinishes={walnut:'Tournament walnut',espresso:'Smoked espresso',honey:'Honey lacquer'} as const
export const clothFinishes={match:'Match cloth',petrol:'Deep teal',sage:'Sage green'} as const
export type TableDress={timber:keyof typeof tableFinishes;cloth:keyof typeof clothFinishes}
const key='rookie-table-finish-v1'
export function tableDress():TableDress{
  let s:Partial<TableDress>={}
  try{s=JSON.parse(localStorage.getItem(key)??'{}')??{}}catch{}
  return {timber:s.timber&&Object.hasOwn(tableFinishes,s.timber)?s.timber:'walnut',cloth:s.cloth&&Object.hasOwn(clothFinishes,s.cloth)?s.cloth:'match'}
}
export function saveDress(value:TableDress){try{localStorage.setItem(key,JSON.stringify(value))}catch{}}
