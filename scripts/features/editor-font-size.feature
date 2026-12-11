Feature: Editor font size
  @record-after-setup
  Scenario: Increase the editor font size
    Given the TextPad app is open and ready for editing
    When I increase the editor font size
    Then the editor displays larger text
